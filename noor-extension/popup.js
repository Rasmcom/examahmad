const TAG = 'NOORDATA:';
const $ = id => document.getElementById(id);
const say = m => { $('msg').textContent = m; };

/* يعمل داخل كل إطار من صفحة نور: يقرأ صفوف الجداول المعروضة فقط، ولا يقرأ خانات كلمات المرور */
function readTables() {
  const rows = [];
  document.querySelectorAll('tr').forEach(tr => {
    // صف الطالب قد يحوي جدولاً صغيراً (روابط عرض / إضافة): نأخذ نص خاناته دون الجداول الداخلية
    const r = [...tr.cells].map(c => {
      let v;
      if (c.querySelector('table')) {
        const k = c.cloneNode(true);
        k.querySelectorAll('table,script,style,select').forEach(e => e.remove());
        v = k.textContent || '';
      } else v = c.innerText || c.textContent || '';
      const i = c.querySelector('input:not([type=hidden]):not([type=password]):not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=image]),select');
      if (i && !v.trim() && !c.querySelector('table')) v = i.value || '';
      return v.replace(/\s+/g, ' ').trim();
    });
    if (r.some(x => x)) rows.push(r);
  });
  return rows;
}

/* «عدد السجلات الكلي» كما تعرضه صفحة نور */
function readTotal() {
  const t = (document.body ? document.body.innerText : '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
  const m = t.match(/عدد السجلات الكلي\s*:?\s*(\d+)/);
  return m ? +m[1] : 0;
}

/* أرقام هويات الطلاب في الصفوف المسحوبة (صف فيه رقم هوية واسم عربي)، دون تكرار */
function studentIds(pages) {
  const ids = new Set();
  pages.forEach(rows => rows.forEach(r => {
    const id = r.map(c => c.replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))).find(c => /^\d{7,12}$/.test(c));
    if (id && r.some(c => /^[\u0621-\u065F\u0671-\u06D3 .'-]{6,80}$/.test(c) && c.includes(' '))) ids.add(id);
  }));
  return ids;
}

/* يضغط رقم صفحة في شريط ترقيم الكشف: عنصر نصه الرقم وبجواره الرقم السابق أو التالي. لا يضغط غير ذلك */
function clickPage(n) {
  const label = e => String(e.tagName === 'INPUT' ? e.value : e.textContent).trim().replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
  const near = [String(n - 1), String(n + 1)].filter(x => x !== '0');
  for (const e of document.querySelectorAll('a,button,input[type=button],input[type=submit]')) {
    if (label(e) !== String(n) || !e.getClientRects().length) continue;
    for (let box = e.parentElement, i = 0; box && i < 4; box = box.parentElement, i++) {
      if (box.textContent.replace(/\s+/g, '').length > 120) break;
      if ([...box.querySelectorAll('a,button,input,span,li,td')].some(x => x !== e && !x.contains(e) && near.includes(label(x)))) { e.click(); return true; }
    }
  }
  return false;
}

/* يعمل داخل تبويب برنامج اللجان */
function deliver(text) {
  if (typeof ingestNoor !== 'function') return false;
  ingestNoor(text);
  return true;
}

const getPages = async () => (await chrome.storage.local.get('pages')).pages || [];
async function refresh() {
  const p = await getPages();
  const n = studentIds(p).size, rows = p.reduce((a, x) => a + x.length, 0);
  $('count').textContent = !p.length ? 'لم يُسحب شيء بعد' : n ? `المسحوب: ${n} طالب · ${p.length} صفحة` : `المسحوب: ${p.length} صفحة · ${rows} صف`;
  ['send', 'copy', 'clear'].forEach(id => { $(id).disabled = !p.length; });
}

/* تبويب برنامج اللجان: الملف على الجهاز، أو صفحته على الإنترنت */
const PROGRAM_PAGE = 'https://rasmcom.github.io/examahmad/';
const isProgram = url => !!url && (url.startsWith('file:') || url.startsWith(PROGRAM_PAGE));

function isNoor(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && (u.hostname === 'noor.moe.gov.sa' || u.hostname.endsWith('.noor.moe.gov.sa'));
  } catch (e) { return false; }
}

const inFrames = async (tabId, func, args, world) =>
  (await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func, args: args || [], ...(world ? { world } : {}) })).map(r => r.result);
const readPage = async tabId => (await inFrames(tabId, readTables)).filter(r => r && r.length > 1);
const totalOf = async tabId => { try { return Math.max(0, ...(await inFrames(tabId, readTotal)).map(x => x || 0)); } catch (e) { return 0; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let PAUSE = 700;
async function noorTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !isNoor(tab.url)) { say('افتح صفحة كشف الطلاب في نور (noor.moe.gov.sa) ثم اضغط السحب.'); return null; }
  return tab;
}
async function keep(found) {
  const pages = await getPages();
  const key = p => [...studentIds([p])].join() || JSON.stringify(p);
  const have = new Set(pages.map(key));
  const fresh = found.filter(p => !have.has(key(p)));
  await chrome.storage.local.set({ pages: pages.concat(fresh) });
  await refresh();
  return fresh;
}
/* ينتظر حتى تتغيّر أسماء الصفحة بعد الانتقال ثم تثبت */
async function waitPage(tabId, before, tries) {
  let prev = '';
  for (let i = 0; i < tries; i++) {
    await sleep(PAUSE);
    let found;
    try { found = await readPage(tabId); } catch (e) { continue; }
    const now = [...studentIds(found)].join();
    if (now && now !== before && now === prev) return found;
    prev = now;
  }
  return null;
}
async function grabAll() {
  const tab = await noorTab();
  if (!tab) return;
  let found = await readPage(tab.id);
  if (!studentIds(found).size) { say('لم أجد قائمة طلاب في هذه الصفحة. اعرض الكشف أولاً.'); return; }
  const total = await totalOf(tab.id);
  const click = async n => (await inFrames(tab.id, clickPage, [n], 'MAIN')).some(x => x);
  say('⏳ جارٍ سحب الصفحات... أبقِ هذه النافذة مفتوحة.');
  // نبدأ من الصفحة الأولى إن كنا في غيرها
  if (await click(1)) found = (await waitPage(tab.id, [...studentIds(found)].join(), 8)) || found;
  const mine = new Set();
  let stopped = '';
  for (let n = 1; n <= 60; n++) {
    studentIds(found).forEach(x => mine.add(x));
    await keep(found);
    say(`⏳ الصفحة ${n}: المجموع ${mine.size}${total ? ' من ' + total : ''}`);
    if (total && mine.size >= total) break;
    const before = [...studentIds(found)].join();
    if (!await click(n + 1)) break;
    found = await waitPage(tab.id, before, 30);
    if (!found) { stopped = `\nلم تظهر الصفحة ${n + 1} في الوقت المتوقع.`; break; }
  }
  if (!total) say(`✅ سُحب ${mine.size} طالب. قارن العدد بنور.` + stopped);
  else if (mine.size >= total) say(`✅ اكتمل الكشف: ${mine.size} من ${total}.`);
  else say(`⚠ سُحب ${mine.size} من ${total} فقط.${stopped}\nانتقل يدوياً إلى بقية الصفحات واسحب كل واحدة بزر «سحب الصفحة المعروضة فقط».`);
}

async function grab() {
  const tab = await noorTab();
  if (!tab) return;
  const found = await readPage(tab.id);
  if (!found.length) { say('لم أجد جدولاً في هذه الصفحة. اعرض الكشف أولاً، أو صدّره Excel.'); return; }
  const pages = await getPages();
  const fresh = await keep(found);
  const here = studentIds(found).size, all = studentIds(pages.concat(fresh)).size;
  const total = await totalOf(tab.id);
  let msg = !fresh.length ? 'هذه الصفحة مسحوبة من قبل.' : here ? `✅ سُحب ${here} طالب من هذه الصفحة.` : '✅ سُحبت الصفحة.';
  if (total && here) msg += all < total ? `
المجموع ${all} من ${total}: انتقل إلى صفحة أخرى من الكشف واسحبها.` : all === total ? `
اكتمل الكشف: ${all} من ${total}.` : `
المسحوب كله ${all} طالب (من عدة كشوف). هذا الكشف: ${total}.`;
  say(msg);
}

async function send() {
  const text = TAG + JSON.stringify(await getPages());
  const tabs = await chrome.tabs.query({});
  for (const t of tabs) {
    if (!isProgram(t.url)) continue;
    try {
      const [r] = await chrome.scripting.executeScript({ target: { tabId: t.id }, world: 'MAIN', func: deliver, args: [text] });
      if (r && r.result) {
        await chrome.tabs.update(t.id, { active: true });
        await chrome.storage.local.remove('pages');
        await refresh();
        say('✅ أُرسلت البيانات إلى برنامج اللجان. انتقل إلى تبويبه لمراجعة العدد.');
        return;
      }
    } catch (e) { /* تبويب لا يُسمح بالوصول إليه */ }
  }
  say('لم أجد برنامج اللجان مفتوحاً.\nافتح صفحته ' + PROGRAM_PAGE + ' في هذا المتصفح، أو افتح الملف من جهازك بعد تفعيل «السماح بالوصول إلى عناوين URL للملفات» من تفاصيل الإضافة. أو استخدم زر النسخ.');
}

async function copy() {
  await navigator.clipboard.writeText(TAG + JSON.stringify(await getPages()));
  say('📋 نُسخت البيانات. ارجع إلى البرنامج واضغط Ctrl+V، ثم امسح المسحوب من هنا.');
}

async function clearAll() {
  await chrome.storage.local.remove('pages');
  await refresh();
  say('مُسح المسحوب.');
}

const run = fn => () => fn().catch(e => say('تعذّر التنفيذ: ' + e.message));
$('grabAll').onclick = run(grabAll);
$('grab').onclick = run(grab);
$('send').onclick = run(send);
$('copy').onclick = run(copy);
$('clear').onclick = run(clearAll);
run(refresh)();
