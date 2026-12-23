import { Server as SocketIOServer } from 'socket.io';
import { Server as HttpServer } from 'http';
import prisma from './db';
import { verifySession } from './core/session';
import { companyOfToken } from './core/resolveCompany';
import { companyKey, isMultiCompany, runAsCompany } from './core/tenant';
import { twoStepRequired } from './middleware/authMiddleware';
import { isAllowedOrigin } from './utils/allowedOrigins';
import { logger } from './utils/logger';

let io: SocketIOServer | null = null;

type RejectCategory =
  | 'missing_token'
  | 'invalid_token'
  | 'user_missing'
  | 'user_inactive'
  | 'insufficient_permissions'
  | 'auth_error';

function rejectAuth(next: (err?: Error) => void, category: RejectCategory, message: string) {
  logger.warn('socket auth rejected', { category, message });
  return next(new Error(message));
}

function activeSocketCount(): number {
  return io?.of('/').sockets.size ?? 0;
}

export const initSocket = (server: HttpServer) => {
  io = new SocketIOServer(server, {
    // Compress WebSocket frames — saves 40–70% bandwidth, reduces kernel socket buffers
    perMessageDeflate: {
      zlibDeflateOptions: { level: 6 }, // Balanced speed vs. compression ratio
      threshold: 512,                   // Only compress frames > 512 bytes
    },
    cors: {
      origin: (origin, callback) => {
        const ok = isAllowedOrigin(origin);
        callback(ok ? null : new Error('Socket CORS: origin not allowed'), ok);
      },
      methods: ['GET', 'POST'],
      credentials: true,
    },
  });

  io.use(async (socket, next) => {
    try {
      const supplied = socket.handshake.auth?.token as string | undefined;
      const cookieHeader = socket.handshake.headers.cookie || '';
      const cookieToken = cookieHeader
        .split(';')
        .map((part) => part.trim())
        .find((part) => part.startsWith('fams_session='))
        ?.slice('fams_session='.length);
      const token = supplied || (cookieToken ? decodeURIComponent(cookieToken) : null);
      if (!token) return rejectAuth(next, 'missing_token', 'Authentication required');

      let claims: { id?: string; role?: string; sv?: number };
      try {
        claims = verifySession(token) as { id?: string; role?: string };
      } catch {
        return rejectAuth(next, 'invalid_token', 'Invalid or expired session');
      }

      if (!claims.id) return rejectAuth(next, 'invalid_token', 'Invalid session');

      const company = isMultiCompany() ? await companyOfToken(token) : undefined;
      if (isMultiCompany() && !company) return rejectAuth(next, 'invalid_token', 'Invalid session');
      const findUser = () => prisma.user.findUnique({
        where: { id: claims.id },
        select: {
          id: true,
          username: true,
          role: true,
          sessionVersion: true,
          mfaEnabled: true,
          worker: { select: { isActive: true } },
        },
      });
      const user = await (company ? runAsCompany(company, async () => await findUser()) : findUser());

      if (!user) return rejectAuth(next, 'user_missing', 'Session user not found');
      if (user.sessionVersion !== (typeof claims.sv === 'number' ? claims.sv : 0)) {
        return rejectAuth(next, 'invalid_token', 'Session ended');
      }
      if (user.worker && !user.worker.isActive) {
        return rejectAuth(next, 'user_inactive', 'Session user is no longer active');
      }
      if (!['admin', 'hr', 'supervisor'].includes(user.role)) {
        return rejectAuth(next, 'insufficient_permissions', 'Insufficient permissions');
      }

      const required = await (company ? runAsCompany(company, async () => await twoStepRequired()) : twoStepRequired());
      if (required && !user.mfaEnabled) return rejectAuth(next, 'insufficient_permissions', 'Set up two-step sign-in first');

      socket.data.user = {
        id: user.id,
        username: user.username,
        role: user.role,
      };
      socket.data.room = `company:${company?.id ?? 0}`;
      next();
    } catch {
      return rejectAuth(next, 'auth_error', 'Invalid or expired session');
    }
  });

  io.on('connection', (socket) => {
    // Live updates only ever go to one company's room
    socket.join(socket.data.room);
    logger.info('socket connected', {
      socketId: socket.id,
      username: socket.data.user?.username ?? 'unknown',
      role: socket.data.user?.role ?? 'unknown',
      activeSockets: activeSocketCount(),
    });

    socket.on('disconnect', (reason) => {
      logger.info('socket disconnected', {
        socketId: socket.id,
        username: socket.data.user?.username ?? 'unknown',
        reason,
        activeSockets: activeSocketCount(),
      });
    });
  });

  return io;
};

/** Sends a live update to the signed-in screens of the current company only. */
export const emitToCompany = (event: string, payload: unknown) => {
  if (!io) {
    throw new Error('Socket.io is not initialized!');
  }
  io.to(`company:${companyKey()}`).emit(event, payload);
};

/** Stop accepting new connections and close existing sockets. */
export function closeSocketServer(): Promise<void> {
  return new Promise((resolve) => {
    if (!io) {
      resolve();
      return;
    }
    const server = io;
    io = null;
    server.close(() => resolve());
  });
}
