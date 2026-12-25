# Chat reminders

Manage one-time and recurring reminders from a single authorized WhatsApp conversation. This package extracts the scheduling logic from the chat assistant and replaces the remote scheduler with an in-memory example.

## Try it

Run `node demo.mjs` and `node --test` with Node.js 24 or newer. The example schedules a weekly garden check at 08:00 UTC, then records one excluded Monday. It sends no messages.

## Request lifecycle

1. The host authenticates the sender, verifies their right to edit reminders and supplies a trusted session key. `parseChatKey` accepts a group or a direct WhatsApp route. Never derive the route from message text.
2. Pass the resulting destination, account ID and unique incoming request ID to `manage(chat, args, rpc, {assertCurrent})`. Check that the current conversation has not changed before writing.
3. Choose an ISO future time with an explicit offset, or a five-field cron string and IANA time zone. The adapter checks the field count and time zone. The scheduler must validate cron semantics.
4. Creation derives a repeatable declaration key from the route, request ID and name. The example backend deduplicates it. A remote adapter must enforce that constraint too.
5. Listing follows pagination and checks owner, account and delivery route on every job. Updating re-reads the job, checks scope and includes a revision when available.

| Action | Effect |
| --- | --- |
| create, list | Create an isolated reminder or enumerate the current conversation. |
| update | Change a time or name. Text replacement is restricted to reminders this component owns. |
| pause, cancel, resume | Change the enabled flag. Cancel preserves the record. |
| skip_date | Prefix a calendar exception to the task text. This is an instruction to the executor, not a scheduler blackout. |

## Integration and limits

The adapter expects cron.add, cron.get, cron.list and cron.update operations. Merge partial payload updates without dropping other settings. Tools are disabled in the demo. Use a separate execution policy and test date changes across daylight saving boundaries before connecting a real scheduler. The fixture does not run a clock, send WhatsApp messages or store a job after exit.

## 中文快速使用

在 Node.js 24 以上执行 `node demo.mjs` 查看创建和排除日期的示例，执行 `node --test` 检查跨群隔离、重复请求、日期和启停逻辑。公开版只使用内存数据，不连接真实账号。

## Related work

[Project directory and development notes](https://github.com/ethanShen1017/engineering-projects) · [MIT license](LICENSE)
