import { createHash } from 'node:crypto';

const groupId = /^\d+(?:-\d+)?@g\.us$/;
const phone = /^\+[1-9]\d{5,14}$/;
const account = /^[a-z0-9][a-z0-9_-]*$/;
const publicTools = [];
const exclusionPrefix = 'WhatsApp reminder date exclusion: ';

export function parseChatKey(key) {
  const m = /^agent:(main|reminders):whatsapp:(?:([a-z0-9_-]+):)?(group|direct):([^:]+)$/.exec(key || '');
  if (!m || !(m[3] === 'group' ? groupId : phone).test(m[4])) return null;
  return { to: m[4], accountId: m[2] || 'default' };
}

function jobInChat(job, chat) {
  const delivery = job?.delivery;
  const owner = parseChatKey(job?.owner?.sessionKey);
  return job?.sessionTarget === 'isolated' && job.payload?.kind === 'agentTurn' &&
    owner?.to === chat.to && owner.accountId === chat.accountId &&
    (job.owner.accountId ?? 'default') === chat.accountId &&
    delivery?.mode === 'announce' && delivery.channel === 'whatsapp' &&
    (delivery.accountId ?? 'default') === chat.accountId &&
    [chat.to, 'whatsapp:' + chat.to].includes(delivery.to);
}

function nonempty(v, limit) {
  if (typeof v !== 'string' || !v.trim() || v.length > limit) throw Error('A nonempty value within the indicated length is required.');
  return v.trim();
}

function jobSchedule(args) {
  if (args.at && args.cron) throw Error('Choose one time or a recurring schedule.');
  if (args.at) {
    const at = new Date(args.at);
    if (!/(Z|[+-]\d{2}:\d{2})$/i.test(args.at) || !Number.isFinite(+at) || +at <= Date.now()) {
      throw Error('Use a future ISO date/time with an explicit UTC offset.');
    }
    return { kind: 'at', at: at.toISOString() };
  }
  const expr = nonempty(args.cron, 128);
  if (expr.split(/\s+/).length !== 5) throw Error('Use a five-field cron expression.');
  const tz = nonempty(args.timezone, 100);
  new Intl.DateTimeFormat('en', { timeZone: tz });
  return { kind: 'cron', expr, tz };
}

function summary(job) {
  const exclusions = (job.payload.message || '').split('\n')
    .filter(line => line.startsWith(exclusionPrefix)).map(line => line.slice(exclusionPrefix.length, exclusionPrefix.length + 10));
  const own = job.agentId === 'reminders' && job.declarationKey?.startsWith('wa-reminder-');
  return { id: job.id, name: job.displayName || job.name, enabled: job.enabled, schedule: job.schedule,
    ...(own ? { text: job.payload.message } : {}), excludedDates: exclusions, nextRunAtMs: job.nextRunAtMs ?? job.state?.nextRunAtMs ?? null };
}

async function list(chat, rpc) {
  const jobs = [];
  let offset = 0;
  for (;;) {
    const page = await rpc('cron.list', { includeDisabled: true, offset, limit: 100 });
    for (const job of page.jobs) if (jobInChat(job, chat)) jobs.push(summary(job));
    if (!page.hasMore) return jobs;
    if (!Number.isSafeInteger(page.nextOffset) || page.nextOffset <= offset) throw Error('Could not read the next reminders page.');
    offset = page.nextOffset;
  }
}

export async function manage(chat, args, rpc, { assertCurrent = () => {} } = {}) {
  if (!chat || !(groupId.test(chat.to) || phone.test(chat.to)) || !account.test(chat.accountId) || !chat.requestId) {
    throw Error('Open reminders from the current WhatsApp conversation.');
  }
  assertCurrent();
  if (args.action === 'list') return { jobs: await list(chat, rpc) };
  if (args.action === 'create') {
    const name = nonempty(args.name, 120);
    const text = nonempty(args.text, 6000);
    const schedule = jobSchedule(args);
    const scope = groupId.test(chat.to) ? 'group' : 'direct';
    const sessionKey = ['agent:reminders:whatsapp', chat.accountId, scope, chat.to].join(':');
    const tag = createHash('sha256').update(JSON.stringify([sessionKey, chat.requestId, name])).digest('hex').slice(0, 32);
    const job = {
      name, declarationKey: 'wa-reminder-' + tag,
      owner: { agentId: 'reminders', sessionKey, accountId: chat.accountId },
      agentId: 'reminders', sessionTarget: 'isolated', wakeMode: 'now',
      schedule, deleteAfterRun: schedule.kind === 'at', failureAlert: false,
      payload: { kind: 'agentTurn', message: text, toolsAllow: publicTools, lightContext: true },
      delivery: { mode: 'announce', channel: 'whatsapp', accountId: chat.accountId, to: chat.to },
    };
    assertCurrent();
    const result = await rpc('cron.add', job);
    return summary(result.job ?? result);
  }
  if (!['update','pause','resume','cancel','skip_date'].includes(args.action)) throw Error('Unknown reminder operation.');
  const id = nonempty(args.id, 80);
  let current;
  try { current = await rpc('cron.get', { id }); } catch { throw Error('This reminder is unavailable in this chat.'); }
  if (!jobInChat(current, chat)) throw Error('This reminder is unavailable in this chat.');
  const patch = {};
  if (['pause','resume','cancel'].includes(args.action)) patch.enabled = args.action === 'resume';
  if (args.action === 'skip_date') {
    const date = args.date;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
        new Date(date).toISOString().slice(0,10) !== date) throw Error('Use one calendar date, YYYY-MM-DD.');
    const exclusion = exclusionPrefix + date + '. Omit checks, lookups and reporting for this target date in every step below. Continue checking all other requested dates.';
    const previous = current.payload.message;
    if (previous.split('\n').includes(exclusion)) return summary(current);
    patch.payload = { kind: 'agentTurn', message: exclusion + '\n' + previous };
  }
  if (args.action === 'update') {
    if (args.text !== undefined) {
      if (current.agentId !== 'reminders' || !current.declarationKey?.startsWith('wa-reminder-')) {
        throw Error('For this existing operator workflow, use skip_date for a target date, change its time or name, pause it, or create a new chat reminder for new instructions.');
      }
      patch.payload = { kind: 'agentTurn', message: nonempty(args.text, 6000) };
    }
    if (args.name !== undefined) patch.displayName = nonempty(args.name, 120);
    if (args.at || args.cron) {
      patch.schedule = jobSchedule(args);
      patch.deleteAfterRun = patch.schedule.kind === 'at';
    }
    if (!Object.keys(patch).length) throw Error('Provide the requested change.');
  }
  assertCurrent();
  const result = await rpc('cron.update', { id, patch,
    ...(current.configRevision ? { expectedConfigRevision: current.configRevision } : {}) });
  return summary(result.job ?? result);
}
