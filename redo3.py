import re
p='index.html'; s=open(p).read()
a=s.index('id="pay" aria'); b=s.index('id="gate"',a)
sec=s[a:b]
# code, unit, days, day rate, OT hours, advance taken, per month, left, taken from
data={'RK':('W01','Packing line 2',26,600,12,6000,2000,2000,'salary'),'LS':('W07','Printing',25,600,4),'MA':('W12','Corrugation',26,600,18),
 'MP':('W15','Packing line 1',24,600,15,4500,1500,1500,'OT pay'),'SV':('W21','Dispatch',26,600,9),'KR':('W24','Pasting',22,500,0),
 'AN':('W28','Die cutting',26,600,6),'GM':('W31','Stitching',25,600,2),'DJ':('W36','Packing line 2',26,500,0),'BK':('W40','Dispatch',23,600,3)}
def row(m):
    line=m.group(0); k=re.search(r'>([A-Z]{2})</span>',line).group(1); d=data[k]
    code,unit,days,rate,ot=d[:5]; adv=d[5:]
    pay=days*rate+ot*100-(adv[1] if adv else 0)
    sub=f'{days} days'+(f' · {ot} h OT' if ot else '')+(' · advance' if adv else '')
    line=re.sub(r'(</b><span>)[^<]*(</span></span>)',lambda x:x.group(1)+sub+x.group(2),line)
    line=re.sub(r'(<span class="fw-time">)[^<]*',lambda x:x.group(1)+f'₹{pay:,}',line)
    return line.replace('<div class="fw-row',f'<div data-w="{"|".join(map(str,d))}" class="fw-row',1)
sec,n=re.subn(r'<div class="fw-row[^\n]*</div>',row,sec); assert n==10
first=sec.index('<div data-w='); end=sec.index('</div>\n        </div>\n        <div class="app__pane app__pane--open')+len('</div>')
sec=sec[:first]+'<div class="queue" data-queue="3600"><div class="queue__track">\n          '+sec[first:end]+'\n          </div></div>'+sec[end:]
sec=sec.replace("and Ravi Kumar's month opened with","and one worker's month at a time, opened with")
s=s[:a]+sec+s[b:]
a='/* the 3 steps hold on screen'
s=s.replace(a,'''/* salary screen: the open month changes with the name at the top of the list */
.app__pane--open .fw-pay, .app__pane--open .fw-bar { transition: opacity .3s ease, transform .4s cubic-bezier(.16,1,.3,1); }
.app__pane--open.is-swap .fw-pay, .app__pane--open.is-swap .fw-bar { opacity: 0; transform: translateY(10px); }
.app__pane--list .fw-row { transition: background-color .5s; }
@media (prefers-reduced-motion: reduce) { .app__pane--open .fw-pay, .app__pane--open .fw-bar { transition: none; } }
'''+a)
open(p,'w').write(s)

p='rotate.js'; js=open(p).read()
a="for (const box of document.querySelectorAll('[data-queue]')) {"
js=js.replace(a,'''// The salary screen: the right side shows the month of the worker at the top of the list.
const rupees = (n) => `₹${n.toLocaleString('en-IN')}`;
function openMonth(app, row) {
  const pane = app.querySelector('.app__pane--open');
  const [code, unit, days, rate, ot, taken, monthly, left, from] = row.dataset.w.split('|');
  pane.classList.add('is-swap');
  setTimeout(() => {
    const [name, where] = pane.querySelectorAll('.fw-bar > b, .fw-bar > b + span');
    name.textContent = row.querySelector('.fw-who b').textContent;
    where.textContent = `${code} · ${unit}`;
    const [worked, extra, back] = pane.querySelectorAll('.fw-lines > .fw-line');
    worked.firstElementChild.textContent = `${days} days at ${rupees(+rate)}`;
    worked.lastElementChild.textContent = rupees(days * rate);
    extra.firstElementChild.textContent = `${ot} overtime hours at ₹100`;
    extra.lastElementChild.textContent = rupees(ot * 100);
    back.firstElementChild.textContent = taken ? `Advance taken back, from ${from}` : 'Advance taken back';
    back.lastElementChild.textContent = taken ? `−${rupees(+monthly)}` : rupees(0);
    const adv = pane.querySelector('.fw-adv');
    adv.style.visibility = taken ? '' : 'hidden';
    if (taken) {
      const [when, plan] = adv.querySelectorAll('.fw-line');
      when.lastElementChild.textContent = rupees(+taken);
      plan.firstElementChild.textContent = `${rupees(+monthly)} a month, from ${from}`;
      plan.lastElementChild.textContent = `${rupees(+left)} left`;
    }
    pane.querySelector('.fw-total b').textContent = row.querySelector('.fw-time').textContent;
    pane.classList.remove('is-swap');
  }, 300);
}

// [data-queue="ms"]: the top row leaves, the rest move up, it joins the end.
'''+a)
js=js.replace("  const track = box.firstElementChild;\n","  const track = box.firstElementChild;\n  const app = box.closest('.app');\n  const watch = app || box;\n")
js=js.replace("}).observe(box);\n  box.addEventListener('pointerenter'","}).observe(watch);\n  watch.addEventListener('pointerenter'").replace("box.addEventListener('pointerleave'","watch.addEventListener('pointerleave'")
a="    // a copy waits at the end"
js=js.replace(a,"""    if (app) {
      first.classList.remove('is-on');
      first.nextElementSibling.classList.add('is-on');
      openMonth(app, first.nextElementSibling);
    }
"""+a)
assert "}, 1800);" in js
js=js.replace("}, 1800);","}, Number(box.dataset.queue) || 1800);")
open(p,'w').write(js)
