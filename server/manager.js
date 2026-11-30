// The marketing manager: an automatic weekly routine on top of the system's own tools.
// Every Sunday morning it reads last week's results, writes a short plan and 3-5 posts for the coming week
// (always as drafts, never published without a person's approval), and every morning it sends one brief
// with the leads to call today. Only campaign/post/lead statistics reach the AI: no lead names, phones or health data.

// The tag on the posts she drafts (kept as it was, so drafts from before still count).
export const MANAGER_TAG = 'מנהל השיווק';
// Who she is: a name and a face (assets/workers/gal.png), on every message she sends.
export const MANAGER_NAME = 'גל';
export const MANAGER_SIGNATURE = 'גל, מנהלת השיווק';
export const MANAGER_AVATAR = '/assets/workers/gal.png';
const DAY = 864e5;
const engagement = p => (p.likes || 0) + (p.comments || 0) + (p.shares || 0);
const short = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

/** Sunday in Israel, from 08:00, once per day-of-run. */
export function weeklyDue(meta, today, weekday, hour) {
  return weekday === 'Sun' && hour >= 8 && meta.managerWeek !== today;
}
export function morningDue(meta, today, hour) {
  return hour >= 8 && meta.managerMorning !== today;
}

/** What the manager knows about the past weeks, without any personal data. */
export function managerContext({ stats, posts, campaigns, connected, now = Date.now() }) {
  const recent = posts.filter(p => p.status === 'פורסם' && p.publishedAt && now - Date.parse(p.publishedAt) < 30 * DAY);
  const top = [...recent].sort((a, b) => engagement(b) - engagement(a)).slice(0, 5)
    .map(p => ({ channel: p.channel, text: short(p.text, 140), engagement: engagement(p) }));
  const upcoming = posts.filter(p => ['מתוזמן', 'טיוטה'].includes(p.status) && p.at && Date.parse(p.at) >= now && Date.parse(p.at) < now + 8 * DAY)
    .map(p => ({ day: new Date(p.at).toISOString().slice(0, 10), channel: p.channel, topic: short(p.topic || p.text, 60) }));
  const active = campaigns.filter(c => c.status === 'פעיל');
  const channels = [...new Set([...(connected.facebook ? ['Facebook'] : []), ...(connected.telegram ? ['Telegram'] : []), ...active.flatMap(c => c.channels || [])])];
  return {
    channels: channels.length ? channels.slice(0, 5) : ['Facebook', 'Instagram'],
    campaigns: active.slice(0, 8).map(c => ({ name: c.name, goal: c.goal, message: short(c.message, 160) })),
    results: {
      leadsWeek: stats.leadsWeek, leadsTotal: stats.leadsTotal, wonTotal: stats.wonTotal, publishedWeek: stats.publishedWeek,
      spent: stats.spent, revenue: stats.revenue, stale: stats.stale, drafts: stats.drafts, blocked: stats.blocked,
      perCampaign: stats.campaigns.map(c => ({ name: c.name, status: c.status, spent: c.spent, leads: c.leads, won: c.won, cpl: c.cpl }))
    },
    topPosts: top,
    upcoming
  };
}

export function managerPrompt(cx, { profile = '', playbook = '', count = 4 } = {}) {
  return `אתה מנהל השיווק של העסק. בכל יום ראשון אתה בוחן את השבוע שעבר ומכין תוכנית לשבוע הקרוב.
${profile ? 'על העסק: ' + profile.slice(0, 600) + '\n' : ''}${playbook ? 'ספר הפעולה שלנו (החלטות ומה עבד):\n' + playbook.slice(0, 1500) + '\n' : ''}
הנתונים (JSON): ${JSON.stringify(cx)}

המשימה:
1. "summary": 3 עד 5 שורות קצרות: מה עבד, מה לא, ומה לעשות השבוע (להגדיל, לעצור או לתקן). רק לפי הנתונים, בלי להמציא מספרים. אם אין מספיק נתונים, אמור זאת ותן כיוון התחלתי.
2. "focus": משפט אחד, המיקוד של השבוע.
3. "posts": ${count} פוסטים לשבוע הקרוב, day מ-0 (מחר) עד 6. channel אחד מ: ${cx.channels.join(', ')}. אל תכפיל ימים וערוצים שכבר יש בהם תוכן ב-"upcoming". גוון בין סוגי תוכן (ערך וטיפ, סיפור או שאלה לקהל, הצעה עם קריאה לפעולה). אם פוסט שייך לקמפיין קיים, כתוב את שמו המדויק ב-"campaign", אחרת "".
כללים: עברית, קצר וברור, קריאה אחת לפעולה בכל פוסט, אימוג'י במידה. בלי הבטחות רפואיות, בלי טענות ריפוי, בלי "לפני/אחרי", בלי מחירים, מספרים או עובדות שלא ניתנו.
החזר JSON תקין בלבד: {"summary":["..."],"focus":"...","posts":[{"day":0,"channel":"...","campaign":"","topic":"נושא בכמה מילים","text":"..."}]}`;
}

export function cleanPlan(raw, channels, campaigns) {
  const byName = new Map(campaigns.map(c => [String(c.name).trim(), c.id]));
  const ch = c => (channels.includes(c) ? c : channels[0]);
  return {
    summary: (Array.isArray(raw?.summary) ? raw.summary : []).map(s => short(s, 300)).filter(Boolean).slice(0, 6),
    focus: short(raw?.focus, 200),
    posts: (Array.isArray(raw?.posts) ? raw.posts : []).slice(0, 5).map(p => ({
      day: Math.min(Math.max(Math.round(+p.day || 0), 0), 6), channel: ch(p.channel),
      campaign: byName.get(String(p.campaign || '').trim()) || '', topic: short(p.topic, 80), text: String(p.text || '').trim().slice(0, 1500)
    })).filter(p => p.text)
  };
}

/** One morning message: leads to call today and what waits for approval. Lead details go only to the private chat. */
export function morningBrief({ leads, posts, today, waLink, appUrl }) {
  const open = l => !['נסגר', 'אבוד'].includes(l.stage);
  const due = leads.filter(l => open(l) && l.next && l.next <= today);
  const waiting = leads.filter(l => l.stage === 'חדש' && !due.includes(l) && Date.parse(today + 'T12:00:00Z') - Date.parse(l.created) > 2 * DAY);
  const drafts = posts.filter(p => p.status === 'טיוטה' && p.pillar === MANAGER_TAG).length;
  const blocked = posts.filter(p => p.status === 'ממתין לבדיקה').length;
  const manual = posts.filter(p => p.status === 'ידני').length;
  if (!due.length && !waiting.length && !drafts && !blocked && !manual) return null;
  const line = l => { const wa = waLink(l.phone); return `• ${short(l.name, 40)} ${l.phone || ''}${wa ? ` 💬 ${wa}` : ''}`; };
  const out = [`☀️ בוקר טוב! כאן ${MANAGER_NAME}, תדריך השיווק להיום`];
  if (due.length) out.push(`\n🔔 לחזור היום (${due.length}):`, ...due.slice(0, 15).map(line));
  if (waiting.length) out.push(`\n📞 לידים חדשים שמחכים יותר מיומיים (${waiting.length}):`, ...waiting.slice(0, 10).map(line));
  if (drafts) out.push(`\n📝 ${drafts} טיוטות שהכנתי מחכות לאישור בלוח התוכן.`);
  if (blocked) out.push(`🛑 ${blocked} פוסטים נעצרו בבדיקת התאימות.`);
  if (manual) out.push(`⏰ ${manual} פוסטים מחכים לפרסום ידני.`);
  if (appUrl) out.push(`\n${appUrl}`);
  return { text: out.join('\n'), due: due.length, waiting: waiting.length, drafts };
}

export function weeklyMessage({ focus, summary, created, ai, aiError, appUrl }) {
  return [`🧭 ${MANAGER_SIGNATURE}: התוכנית לשבוע`, focus && `🎯 מיקוד: ${focus}`, summary.map(s => '• ' + s).join('\n'),
    created && `📝 הכנתי ${created} טיוטות לשבוע. שום דבר לא יתפרסם עד שתאשרו בלוח התוכן.`,
    !ai && `(${aiError ? 'ה-AI לא היה זמין: ' + short(aiError, 120) : 'בלי מפתח AI אין טיוטות, רק סיכום'}. אפשר להריץ שוב מהסקירה.)`,
    appUrl, `${MANAGER_SIGNATURE} 💚`].filter(Boolean).join('\n\n');
}
