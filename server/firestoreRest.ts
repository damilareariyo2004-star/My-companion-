// Minimal server-side Firestore client (REST API + service account). No extra dependency.
// The service account bypasses security rules, so these collections stay closed to browsers.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

export interface FirestoreDoc {
  data: Record<string, string | number>;
  updateTime: string;
}

export function readServiceAccount(raw = process.env.FIREBASE_SERVICE_ACCOUNT || ''): ServiceAccount | null {
  const text = raw.trim();
  if (!text) return null;
  try {
    const json = text.startsWith('{') ? text : Buffer.from(text, 'base64').toString('utf-8');
    const sa = JSON.parse(json) as Partial<ServiceAccount>;
    if (!sa.project_id || !sa.client_email || !sa.private_key) throw new Error('missing fields');
    return sa as ServiceAccount;
  } catch {
    console.error('FIREBASE_SERVICE_ACCOUNT is set but is not a valid service account key.');
    return null;
  }
}

function databaseId(projectId: string): string {
  if (process.env.FIRESTORE_DATABASE_ID) return process.env.FIRESTORE_DATABASE_ID.trim();
  try {
    const cfg = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf-8')
    ) as { projectId?: string; firestoreDatabaseId?: string };
    if (cfg.projectId === projectId && cfg.firestoreDatabaseId) return cfg.firestoreDatabaseId;
  } catch {
    // No app config: use the default database
  }
  return '(default)';
}

const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');

export class FirestoreRest {
  private token = '';
  private tokenExpiresAt = 0;
  private readonly root: string;

  constructor(private readonly sa: ServiceAccount) {
    this.root = `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/${databaseId(sa.project_id)}/documents`;
  }

  private async accessToken(): Promise<string> {
    if (this.token && Date.now() < this.tokenExpiresAt) return this.token;
    const now = Math.floor(Date.now() / 1000);
    const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
      iss: this.sa.client_email,
      scope: 'https://www.googleapis.com/auth/datastore',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    })}`;
    const signature = crypto.createSign('RSA-SHA256').update(unsigned).sign(this.sa.private_key, 'base64url');
    const resp = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${unsigned}.${signature}`,
      }).toString(),
    });
    if (!resp.ok) throw new Error(`Google sign-in for Firestore failed (${resp.status})`);
    const json = (await resp.json()) as { access_token: string; expires_in: number };
    this.token = json.access_token;
    this.tokenExpiresAt = Date.now() + (json.expires_in - 60) * 1000;
    return this.token;
  }

  private async call(url: string, method: string, body?: object): Promise<Response> {
    return fetch(url, {
      method,
      headers: { Authorization: `Bearer ${await this.accessToken()}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  private static encode(data: Record<string, string | number>) {
    return {
      fields: Object.fromEntries(
        Object.entries(data).map(([k, v]) => [
          k,
          typeof v === 'number' ? { integerValue: String(Math.round(v)) } : { stringValue: v },
        ])
      ),
    };
  }

  private static decode(doc: {
    fields?: Record<string, { stringValue?: string; integerValue?: string }>;
    updateTime: string;
  }): FirestoreDoc {
    const data: Record<string, string | number> = {};
    for (const [k, v] of Object.entries(doc.fields ?? {})) {
      data[k] = v.integerValue !== undefined ? Number(v.integerValue) : v.stringValue ?? '';
    }
    return { data, updateTime: doc.updateTime };
  }

  async get(collection: string, id: string): Promise<FirestoreDoc | null> {
    const resp = await this.call(`${this.root}/${collection}/${id}`, 'GET');
    if (resp.status === 404) return null;
    if (!resp.ok) throw new Error(`Firestore read failed (${resp.status})`);
    return FirestoreRest.decode(await resp.json());
  }

  async list(collection: string): Promise<FirestoreDoc[]> {
    const docs: FirestoreDoc[] = [];
    let pageToken = '';
    do {
      const query = `?pageSize=300${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
      const resp = await this.call(`${this.root}/${collection}${query}`, 'GET');
      if (!resp.ok) throw new Error(`Firestore list failed (${resp.status})`);
      const json = (await resp.json()) as { documents?: unknown[]; nextPageToken?: string };
      docs.push(...(json.documents ?? []).map((d) => FirestoreRest.decode(d)));
      pageToken = json.nextPageToken ?? '';
    } while (pageToken);
    return docs;
  }

  async set(collection: string, id: string, data: Record<string, string | number>): Promise<void> {
    const resp = await this.call(`${this.root}/${collection}/${id}`, 'PATCH', FirestoreRest.encode(data));
    if (!resp.ok) throw new Error(`Firestore write failed (${resp.status})`);
  }

  /** Atomic write that only succeeds if the document is new, or unchanged since `updateTime`. */
  async setIf(
    collection: string,
    id: string,
    data: Record<string, string | number>,
    updateTime?: string
  ): Promise<boolean> {
    const condition = updateTime
      ? `currentDocument.updateTime=${encodeURIComponent(updateTime)}`
      : 'currentDocument.exists=false';
    const resp = await this.call(
      `${this.root}/${collection}/${id}?${condition}`,
      'PATCH',
      FirestoreRest.encode(data)
    );
    if (resp.ok) return true;
    if (resp.status === 409 || resp.status === 412 || resp.status === 400) {
      const text = await resp.text();
      if (/ALREADY_EXISTS|FAILED_PRECONDITION|ABORTED/.test(text)) return false;
    }
    throw new Error(`Firestore conditional write failed (${resp.status})`);
  }

  async remove(collection: string, id: string): Promise<void> {
    const resp = await this.call(`${this.root}/${collection}/${id}`, 'DELETE');
    if (!resp.ok && resp.status !== 404) throw new Error(`Firestore delete failed (${resp.status})`);
  }
}
