const TINTS = ['#cbd6fd', '#c6f3d4', '#fbe795', '#f8cccc', '#f3e2d0', '#cbeaf6'];

/** A worker's photo, or their initials on a soft colour that stays the same for the same name */
export function Avatar({ name, photo }: { name: string; photo?: string | null }) {
  if (photo) return <img className="fams-av" src={photo} alt="" width="40" height="40" />;
  const tint = TINTS[[...name].reduce((sum, c) => sum + c.charCodeAt(0), 0) % TINTS.length];
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join('').toUpperCase();
  return <span className="fams-av" style={{ background: tint }} aria-hidden="true">{initials}</span>;
}

export function Person({ name, detail, photo }: { name: string; detail: string; photo?: string | null }) {
  return (
    <div className="fams-person">
      <Avatar name={name} photo={photo} />
      <span>
        <b>{name}</b>
        <small>{detail}</small>
      </span>
    </div>
  );
}
