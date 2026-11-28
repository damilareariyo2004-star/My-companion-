/**
 * Optional Firebase Cloud Functions (2nd Gen) Scheduled Function for production FCM delivery.
 * When deployed to a Firebase Blaze project (`firebase deploy --only functions`),
 * this runs every minute in the cloud even when your browser or preview server is asleep.
 */

/*
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';

initializeApp();
const db = getFirestore('ai-studio-3347fad3-4390-448b-8ba5-fa5c669aa369');

export const dispatchCompanionReminders = onSchedule('every 1 minutes', async () => {
  const nowMs = Date.now();
  const usersSnap = await db.collection('users').get();

  for (const userDoc of usersSnap.docs) {
    const userId = userDoc.id;
    const subsSnap = await db.collection(`users/${userId}/pushSubscriptions`).get();
    const fcmTokens = subsSnap.docs
      .map((d) => d.data().fcmToken as string)
      .filter((t) => typeof t === 'string' && t.length > 0);

    if (fcmTokens.length === 0) continue;

    const dueSnap = await db
      .collection(`users/${userId}/reminders`)
      .where('status', '==', 'pending')
      .where('dueAtMs', '<=', nowMs)
      .get();

    for (const remDoc of dueSnap.docs) {
      const rem = remDoc.data();
      if (rem.dueAtMs < nowMs - 120_000) continue;

      await getMessaging().sendEachForMulticast({
        tokens: fcmTokens,
        notification: {
          title: 'Companion Reminder',
          body: String(rem.title || 'Time for your reminder'),
        },
        data: {
          kind: 'reminder',
          id: remDoc.id,
        },
        android: {
          priority: 'high',
          notification: {
            channelId: 'companion_alerts',
          },
        },
      });
    }
  }
});
*/
export {};
