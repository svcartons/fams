import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { signUp, login as apiLogin } from '../../api/client';
import { useAuth } from '../hooks/useAuth';
import { AuthField, AuthInput, AuthLayout, AuthNotice, AuthSubmit } from './layout/AuthLayout';

const WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const STEPS = ['Your business', 'Shifts and attendance', 'Pay', 'Logins, kiosk and consent'];

type Shift = { name: string; startTime: string; endTime: string; workers: string };

export function Register() {
  const navigate = useNavigate();
  const { login } = useAuth();
  const [step, setStep] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [account, setAccount] = useState({ companyName: '', name: '', mobile: '', username: '', password: '' });
  const [shifts, setShifts] = useState<Shift[]>([{ name: 'General', startTime: '09:00', endTime: '18:00', workers: '' }]);
  const [lunch, setLunch] = useState('30');
  const [weeklyOff, setWeeklyOff] = useState('0');
  const [offDayPay, setOffDayPay] = useState('1.5');
  const [holidayPay, setHolidayPay] = useState('2');
  const [holidays, setHolidays] = useState<string[]>([]);
  const [holiday, setHoliday] = useState('');
  const [answers, setAnswers] = useState<Record<string, string>>({});

  const field = (key: keyof typeof account, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <AuthField label={label}>
      <AuthInput required value={account[key]} onChange={(e) => setAccount({ ...account, [key]: e.target.value })} {...extra} />
    </AuthField>
  );
  // Each step starts at its top, not where the last one was left
  useEffect(() => {
    document.querySelector('.fams-auth-card')?.scrollIntoView({ block: 'start' });
  }, [step]);

  const answer = (key: string) => answers[key] ?? '';
  const setAnswer = (key: string, value: string) => setAnswers({ ...answers, [key]: value });
  /** An optional question, typed. */
  const ask = (key: string, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <AuthField label={label}>
      <AuthInput maxLength={300} value={answer(key)} onChange={(e) => setAnswer(key, e.target.value)} {...extra} />
    </AuthField>
  );
  /** An optional question with set answers. */
  const pick = (key: string, label: string, options: string[]) => (
    <AuthField label={label}>
      <select className="fams-input fams-auth-input" value={answer(key)} onChange={(e) => setAnswer(key, e.target.value)}>
        <option value="">Choose</option>
        {options.map((option) => <option key={option} value={option}>{option}</option>)}
      </select>
    </AuthField>
  );
  const changeShift = (i: number, change: Partial<Shift>) =>
    setShifts(shifts.map((s, n) => (n === i ? { ...s, ...change } : s)));
  const payChoice = (label: string, value: string, set: (v: string) => void) => (
    <AuthField label={label}>
      <select className="fams-input fams-auth-input" value={value} onChange={(e) => set(e.target.value)}>
        <option value="">No extra pay</option>
        <option value="1.5">1.5 times the daily wage</option>
        <option value="2">2 times the daily wage</option>
      </select>
    </AuthField>
  );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (step < STEPS.length - 1) return setStep(step + 1);
    setLoading(true);
    try {
      await signUp({
        ...account,
        shifts: shifts.map((s) => ({ ...s, workers: Number(s.workers) })),
        lunchMinutes: Number(lunch),
        weeklyOff: weeklyOff === '' ? [] : [Number(weeklyOff)],
        offDayPay: weeklyOff === '' || offDayPay === '' ? null : Number(offDayPay),
        holidayPay: holidayPay === '' ? null : Number(holidayPay),
        holidays,
        answers,
      });
    } catch (err: any) {
      setError(err.message || 'Your company could not be set up.');
      setLoading(false);
      return;
    }
    try {
      const data = await apiLogin(account.username, account.password);
      login(data.user as any, data.token);
      toast.success('Your company is ready.');
      navigate('/today');
    } catch {
      toast.success('Your company is ready. Sign in to continue.');
      navigate('/login');
    }
  };

  return (
    <AuthLayout
      title="Register your company"
      subtitle={`Step ${step + 1} of ${STEPS.length}: ${STEPS[step]}`}
      footer={<Link to="/login" className="fams-auth-link">Already registered? Sign in</Link>}
    >
      {error && <AuthNotice tone="danger">{error}</AuthNotice>}
      <form onSubmit={submit}>
        {step === 0 && <>
          {field('companyName', 'Company name', { minLength: 2, maxLength: 80, autoComplete: 'organization' })}
          {ask('address', 'Company address', { autoComplete: 'street-address' })}
          {field('name', 'Main contact name', { maxLength: 80, autoComplete: 'name' })}
          {field('mobile', 'Mobile number', { type: 'tel', inputMode: 'tel', placeholder: '98765 43210', autoComplete: 'tel' })}
          {ask('email', 'Email', { type: 'email', autoComplete: 'email' })}
          {field('username', 'Username', { pattern: '[A-Za-z0-9._\\-]{3,30}', title: '3 to 30 letters, numbers, dots or dashes', autoComplete: 'username' })}
          {field('password', 'Password (12 characters or more)', { type: 'password', minLength: 12, maxLength: 72, autoComplete: 'new-password' })}
        </>}

        {step === 1 && <>
          {shifts.map((s, i) => (
            <fieldset key={i} className="mb-3 border-b border-[var(--border)] pb-1">
              <AuthField label="Shift name">
                <AuthInput required maxLength={40} value={s.name} onChange={(e) => changeShift(i, { name: e.target.value })} />
              </AuthField>
              <div className="grid grid-cols-2 gap-3">
                <AuthField label="Starts">
                  <AuthInput type="time" required value={s.startTime} onChange={(e) => changeShift(i, { startTime: e.target.value })} />
                </AuthField>
                <AuthField label="Ends">
                  <AuthInput type="time" required value={s.endTime} onChange={(e) => changeShift(i, { endTime: e.target.value })} />
                </AuthField>
              </div>
              <AuthField label="Workers on this shift">
                <AuthInput type="number" required min={1} max={10000} value={s.workers} onChange={(e) => changeShift(i, { workers: e.target.value })} />
              </AuthField>
              {shifts.length > 1 && (
                <button type="button" className="fams-auth-link mb-2" onClick={() => setShifts(shifts.filter((_, n) => n !== i))}>Remove shift</button>
              )}
            </fieldset>
          ))}
          {shifts.length < 6 && (
            <button type="button" className="fams-auth-link mb-4" onClick={() => setShifts([...shifts, { name: '', startTime: '', endTime: '', workers: '' }])}>
              Add another shift
            </button>
          )}
          <AuthNotice>A shift that ends after midnight counts as a night shift.</AuthNotice>
          {ask('sites', 'How many sites or gates?')}
          {ask('breakTimes', 'When are lunch and tea breaks?', { placeholder: 'Lunch 1:00 to 1:30, tea 4:00' })}
          <AuthField label="Paid lunch (minutes, 0 if lunch is not paid)">
            <AuthInput type="number" required min={0} max={120} value={lunch} onChange={(e) => setLunch(e.target.value)} />
          </AuthField>
          <p className="mb-4 text-[12px] text-[var(--muted)]">Tea breaks are always paid.</p>
          {ask('lateness', 'How late can someone be before it counts?')}
          {answer('lateness') && <AuthNotice tone="warning">FAMS does not cut pay for lateness yet. Pay follows the hours worked.</AuthNotice>}
        </>}

        {step === 2 && <>
          <AuthNotice>
            How FAMS pays: a full shift is a full day. Time after the shift is overtime, at each worker's hourly rate.
            A short day is paid for the hours worked. A forgotten check-out is flagged for you to fix.
          </AuthNotice>
          {pick('payType', 'How are workers paid?', ['Daily wage', 'Hourly', 'Monthly'])}
          {['Hourly', 'Monthly'].includes(answer('payType')) && (
            <AuthNotice tone="warning">FAMS works out pay from a daily wage only, so {answer('payType').toLowerCase()} pay is not supported yet.</AuthNotice>
          )}
          <AuthField label="Weekly off day">
            <select className="fams-input fams-auth-input" value={weeklyOff} onChange={(e) => setWeeklyOff(e.target.value)}>
              {WEEK.map((day, i) => <option key={day} value={i}>{day}</option>)}
              <option value="">No weekly off</option>
            </select>
          </AuthField>
          {weeklyOff !== '' && payChoice('Pay for working on the weekly off', offDayPay, setOffDayPay)}
          {payChoice('Pay for working on a holiday', holidayPay, setHolidayPay)}
          <AuthField label="Holiday dates (you can add more later)">
            <div className="flex gap-2">
              <AuthInput type="date" value={holiday} onChange={(e) => setHoliday(e.target.value)} />
              <button type="button" className="fams-btn fams-btn-outline" disabled={!holiday}
                onClick={() => { setHolidays([...new Set([...holidays, holiday])].sort()); setHoliday(''); }}>Add</button>
            </div>
          </AuthField>
          {holidays.map((d) => (
            <button key={d} type="button" className="fams-auth-link mr-3 mb-3" onClick={() => setHolidays(holidays.filter((x) => x !== d))}>
              {new Date(`${d}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })} ✕
            </button>
          ))}
          {ask('advances', 'Do you give advances or make deductions?')}
          {answer('advances') && <AuthNotice tone="warning">FAMS does not handle advances or deductions yet.</AuthNotice>}
          {ask('payDay', 'Which day do you pay?')}
          {ask('report', 'What report does your accountant need?')}
        </>}

        {step === 3 && <>
          {ask('logins', 'Who needs a login, and what may they see?', { placeholder: 'Owner, accounts, supervisor' })}
          <p className="mb-4 text-[12px] text-[var(--muted)]">You add their logins and permissions after signing in.</p>
          {pick('device', 'Do you have a tablet or phone with a good camera?', ['Yes', 'No', 'Not sure'])}
          {pick('powerInternet', 'Is there power and internet at the gate?', ['Both', 'Power only', 'Neither', 'Not sure'])}
          {pick('light', 'Is there enough light at the gate to see faces?', ['Yes', 'No', 'Not sure'])}
          <AuthNotice tone="warning">FAMS stores face data and does not record consent yet. Collect signed consent before you register anyone's face.</AuthNotice>
          {pick('consent', 'Have workers been told about face scanning, and will they sign consent?', ['Yes', 'Not yet', 'No'])}
          {ask('consentLanguage', 'In which language?')}
          {ask('refusal', 'How will someone who refuses mark attendance?')}
          {answer('refusal') && <AuthNotice>The kiosk only reads faces. You can enter their attendance under Corrections.</AuthNotice>}
          {pick('under18', 'Is anyone under 18?', ['No', 'Yes'])}
          {answer('under18') === 'Yes' && <AuthNotice tone="warning">Check what the law requires before registering anyone under 18.</AuthNotice>}
          {ask('records', 'Do you have existing worker records we can use?')}
          {ask('startDate', 'When do you want to start?', { type: 'date' })}
          {pick('parallelRun', 'Will you run your old method alongside for the first two weeks?', ['Yes', 'No', 'Not sure'])}
        </>}

        {step > 0 && (
          <button type="button" className="fams-btn fams-btn-outline w-full" disabled={loading} onClick={() => { setError(null); setStep(step - 1); }}>
            Back
          </button>
        )}
        <AuthSubmit loading={loading} loadingLabel="Setting up your company...">
          {step < STEPS.length - 1 ? 'Continue' : 'Create my company'}
        </AuthSubmit>
      </form>
    </AuthLayout>
  );
}
