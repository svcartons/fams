/** Public. Keep it true to what the software does: change it when the data does. */
import { ReactNode } from 'react';
import { Link } from 'react-router';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-6">
      <h2 className="text-[15px] font-semibold text-[var(--text)] mb-2">{title}</h2>
      <div className="space-y-2 text-[13px] leading-relaxed text-[var(--text)]">{children}</div>
    </section>
  );
}

const List = ({ items }: { items: string[] }) => (
  <ul className="list-disc pl-5 space-y-1">{items.map((item) => <li key={item}>{item}</li>)}</ul>
);

export function Privacy() {
  return (
    <main className="fams-page h-screen overflow-y-auto">
      <article className="max-w-2xl mx-auto p-5 pb-12">
        <Link to="/" className="fams-auth-link text-[13px]">← Back</Link>
        <h1 className="text-[22px] font-semibold text-[var(--text)] mt-3">Privacy policy</h1>
        <p className="text-[12px] text-[var(--muted)]">FAMS, Factory Attendance Management · Last updated 27 December 2026</p>

        <Section title="Who is responsible">
          <p>The employer or factory using FAMS decides what is recorded about its workers and why. The provider of FAMS runs the software for them.</p>
          <p>To ask about your data, speak to your employer or their FAMS administrator.</p>
        </Section>

        <Section title="What is recorded">
          <List items={[
            'Workers: name, employee code, department, role, shift and, if entered, phone and email.',
            'Face data: a face template used to recognise you, and a photo of your face.',
            'Checks: the day you agreed to face scanning, that you are 18 or older, and which type of ID card was seen, by whom and when. The ID number and pictures of the card are never stored.',
            'Attendance: check-in, check-out and break times, and corrections made to them.',
            'Punch photos: a picture taken when a punch is made or refused.',
            'Advances: the amounts you were shown, your answer, and a photo taken when you answered.',
            'Pay: daily wage, overtime rate, bonuses and deductions with what they were for, and salary exports.',
            'Accounts: name, username, email if used, and a protected form of the password.',
            'Pilot requests from our website: name, mobile number, factory, city, number of workers, your answers about shifts and pay, and your message, kept by the provider of FAMS to contact you.',
            'Security records: sign-ins and changes made, with the internet (IP) address.',
          ]} />
        </Section>

        <Section title="Why it is used">
          <p>To record attendance, work out pay, stop one person punching for another, and keep the system secure. It is not sold or used for advertising.</p>
        </Section>

        <Section title="Error and problem reports">
          <p>When something goes wrong, the app, the kiosk or the server sends a report to the provider of FAMS by itself. A signed-in user can also send one with “Report a problem”.</p>
          <p>A report holds the error message, the screen, the app version, the browser and device type, screen size, the kiosk’s name if one was given, the company, and the user’s role with part of an internal ID. A typed report holds what you wrote.</p>
          <p>Passwords, sign-in tokens, email addresses, photos and long numbers are removed automatically. A name written inside a message can remain, so do not type personal details into a report.</p>
        </Section>

        <Section title="Where it goes">
          <List items={[
            'The database and servers of the hosting services this system runs on.',
            'A paired kiosk receives face templates so it can recognise workers. Punches made without internet stay on the tablet until they are sent.',
            'A daily backup file on your employer’s own computer, if they turn it on. It is encrypted, holds face templates and face photos but no punch photos, and only the provider of FAMS can open it.',
            'WhatsApp, when your employer sends you a link to your payslip. The message has your name, the month and the link, not your pay. The link needs the last 4 digits of your phone number and stops after 14 days.',
            'Email or web addresses your administrator sets for alerts, which can include worker names.',
            'Google, which serves the fonts, and provides Google Sign-In where it is used.',
          ]} />
        </Section>

        <Section title="How long it is kept">
          <List items={[
            'Punch photos are deleted after 60 days, unless your administrator sets another period.',
            'The photo with an advance is deleted once the advance is paid back. The written answer stays.',
            'When a worker is removed, their face template and photos are deleted at once. Their name, attendance and pay records stay.',
            'Attendance, pay and security records are kept until your employer asks for them to be removed.',
            'Error reports are limited to 2,000. The oldest fixed ones are deleted first.',
            'Deleted data can remain in backups until those backups expire. On your employer’s computer the newest 30 daily files are kept.',
          ]} />
        </Section>

        <Section title="Protection">
          <p>Face templates, face photos and punch photos are stored encrypted. Access needs a sign-in, and what a person can see depends on their role.</p>
        </Section>

        <Section title="Your choices">
          <p>You can ask your employer what is held about you, to correct it, or to delete it, and you can withdraw consent to face scanning. Ask them about another way to record attendance. Some records may have to be kept for pay or legal reasons.</p>
        </Section>

        <Section title="Cookies and device storage">
          <p>FAMS uses a sign-in cookie and stores what it needs to work on your device, such as the kiosk’s key and unsent punches. It uses no advertising or tracking cookies.</p>
        </Section>
      </article>
    </main>
  );
}
