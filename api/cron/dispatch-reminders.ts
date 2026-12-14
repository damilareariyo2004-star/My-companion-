import type { IncomingMessage, ServerResponse } from 'node:http';
import { PushScheduleStore } from '../../server/pushStore';
import { PushDispatcher } from '../../server/pushDispatcher';

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const cronSecret = (process.env.CRON_SECRET || '').trim();
  if (cronSecret) {
    const authHeader = String(req.headers.authorization || '').trim();
    if (authHeader !== `Bearer ${cronSecret}`) {
      res.statusCode = 401;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized cron request.' }));
      return;
    }
  }

  const store = new PushScheduleStore();
  const dispatcher = new PushDispatcher(store);
  const summary = await dispatcher.dispatchDueNotifications();

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json');
  res.end(
    JSON.stringify({
      ok: !summary.skippedUnconfigured,
      ...summary,
    })
  );
}
