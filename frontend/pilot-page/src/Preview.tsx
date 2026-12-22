/** Their own FAMS, filled in by client.ts as they answer. It repeats the form, so screen readers skip it. */
const PEOPLE = [
  ['MA', 'Murugan A', 'Corrugation', '7:52 am'],
  ['KR', 'Kavitha R', 'Pasting', '7:55 am'],
  ['SV', 'Selvam V', 'Dispatch', '7:58 am'],
];

export const Preview = () => (
  <aside className="plan glass" data-plan aria-hidden="true">
    <div className="plan__head">
      <p className="plan__name" data-p="factory">Your factory</p>
      <p className="plan__city" data-p="city">Your city</p>
    </div>
    <div className="plan__stats">
      <div><b data-p="workers">0</b><span>workers</span></div>
      <div><b data-p="shifts">1</b><span data-p="shiftWord">shift a day</span></div>
    </div>
    <div className="day" data-shifts="1">{[1, 2, 3].map(n => <i key={n}><span>Shift {n}</span></i>)}</div>
    <ul className="plan__rows">
      {PEOPLE.map(([initials, name, team, time], i) => (
        <li key={name} style={{['--i' as string]: i}}><i>{initials}</i><p><b>{name}</b><span>{team}</span></p><time>{time}</time><em>In</em></li>
      ))}
    </ul>
    <div className="plan__swap" data-show="attendance"><s data-p="attendance">Paper register</s><b>Face check-in</b></div>
    <div className="plan__call" data-show="call"><b data-p="call">We call you</b><span data-p="callWhen" /></div>
  </aside>
);
