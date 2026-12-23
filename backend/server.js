 const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { Pool } = require('pg');

const PORT = process.env.PORT || 5000;
const JWT_SECRET = process.env.JWT_SECRET;
const EMAIL_USER = process.env.EMAIL_USER;
const BREVO_API_KEY = process.env.BREVO_API_KEY;
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET;
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET;
const GOOGLE_REDIRECT_URI = process.env.GOOGLE_REDIRECT_URI;
const GOOGLE_CONFIGURED = Boolean(
  GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET && GOOGLE_REDIRECT_URI
);
const SALT_ROUNDS = 10;
const TOKEN_EXPIRY = '7d';
const MAX_OTP_ATTEMPTS = 5;

if (!JWT_SECRET) {
  console.error('JWT_SECRET environment variable is required.');
  process.exit(1);
}

if (!EMAIL_USER || !BREVO_API_KEY) {
  console.error('EMAIL_USER and BREVO_API_KEY environment variables are required.');
  process.exit(1);
}

if (!WEBHOOK_SECRET) {
  console.warn('WEBHOOK_SECRET is not set. All webhook requests will be rejected.');
}

if (!GOOGLE_CONFIGURED) {
  console.warn(
    'GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, or GOOGLE_REDIRECT_URI is not set. Gmail routes are disabled.'
  );
}

// Separate secret so OAuth state tokens can never be used as login tokens.
const OAUTH_STATE_SECRET = `${JWT_SECRET}:gmail-oauth-state`;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

const app = express();
app.use(cors());
app.use(
  express.json({
    verify: (req, res, buf) => {
      req.rawBody = buf;
    },
  })
);

// ---------- Helpers ----------

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STRONG_PASSWORD_REGEX = /^(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;

// Keeps login timing similar when the email does not exist.
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', SALT_ROUNDS);

const VALID_SOURCES = ['gmail', 'outlook', 'github', 'linkedin', 'slack'];

const isNonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';

// Constant-time secret comparison; fails closed if no secret is configured.
const secretsMatch = (provided) => {
  if (!WEBHOOK_SECRET || typeof provided !== 'string') return false;
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(WEBHOOK_SECRET).digest();
  return crypto.timingSafeEqual(a, b);
};

// Verifies GitHub's X-Hub-Signature-256 header; fails closed if no secret is configured.
const verifyGithubSignature = (req) => {
  const signature = req.headers['x-hub-signature-256'];
  if (!WEBHOOK_SECRET || typeof signature !== 'string') return false;

  const payload = req.rawBody || Buffer.from(JSON.stringify(req.body));
  const expected =
    'sha256=' + crypto.createHmac('sha256', WEBHOOK_SECRET).update(payload).digest('hex');

  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://www.googleapis.com/oauth2/v2/userinfo';
const GMAIL_API_URL = 'https://gmail.googleapis.com/gmail/v1/users/me';
const GMAIL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/userinfo.email',
];

const googleTokenRequest = async (params) => {
  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: GOOGLE_CLIENT_ID,
      client_secret: GOOGLE_CLIENT_SECRET,
      ...params,
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Google token error (${response.status}): ${errorText}`);
  }

  return response.json();
};

const googleApiGet = async (url, accessToken) => {
  const response = await fetch(url, {
    headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Google API error (${response.status}): ${errorText}`);
  }

  return response.json();
};

const getHeader = (headers, name) =>
  (headers || []).find((h) => h.name.toLowerCase() === name.toLowerCase())?.value;

const generateOtp = () => String(crypto.randomInt(100000, 1000000));

const signToken = (user) =>
  jwt.sign({ user_id: user.id, email: user.email }, JWT_SECRET, {
    expiresIn: TOKEN_EXPIRY,
  });

const sendOtpEmail = async (email, otp) => {
  const response = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'api-key': BREVO_API_KEY,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      sender: { name: 'PulseDesk', email: EMAIL_USER },
      to: [{ email }],
      subject: 'Your PulseDesk verification code',
      htmlContent: `<p>Your PulseDesk verification code is:</p><h2 style="letter-spacing:4px;">${otp}</h2><p>This code expires in 5 minutes.</p>`,
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Brevo API error (${response.status}): ${errorText}`);
  }
};

// ---------- Middleware ----------

const verifyToken = (req, res, next) => {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');

  if (scheme !== 'Bearer' || !token) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = { user_id: decoded.user_id, email: decoded.email };
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
};

// ---------- Auth Routes ----------

app.post('/api/auth/signup', async (req, res) => {
  try {
    const { email, password } = req.body || {};

    if (typeof email !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const normalizedEmail = email.trim().toLowerCase();

    if (!EMAIL_REGEX.test(normalizedEmail)) {
      return res.status(400).json({ error: 'Invalid email address' });
    }

    if (!STRONG_PASSWORD_REGEX.test(password)) {
      return res.status(400).json({
        error:
          'Password must be at least 8 characters and include 1 uppercase letter, 1 number, and 1 special character',
      });
    }

    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
    const otp = generateOtp();

    await pool.query(
      `INSERT INTO users (email, password_hash, is_verified, otp_code, otp_expires_at, otp_attempts)
       VALUES ($1, $2, FALSE, $3, NOW() + INTERVAL '5 minutes', 0)`,
      [normalizedEmail, passwordHash, otp]
    );

    try {
      await sendOtpEmail(normalizedEmail, otp);
    } catch (mailErr) {
      console.error('Signup OTP email error:', mailErr);
      return res.status(500).json({
        error: 'Account created, but the OTP email could not be sent. Please request a new OTP.',
      });
    }

    return res.status(201).json({ message: 'OTP sent to email', email: normalizedEmail });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Email already registered' });
    }
    console.error('Signup error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/auth/verify-otp', async (req, res) => {
  try {
    const { email, otp } = req.body || {};

    if (typeof email !== 'string' || (typeof otp !== 'string' && typeof otp !== 'number')) {
      return res.status(400).json({ error: 'Email and OTP are required' });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const submittedOtp = String(otp).trim();

    const { rows } = await pool.query(
      `SELECT id, email, otp_code, otp_attempts, (NOW() > otp_expires_at) AS otp_expired
       FROM users
       WHERE email = $1`,
      [normalizedEmail]
    );

    const user = rows[0];

    if (!user || !user.otp_code) {
      return res.status(400).json({ error: 'Invalid OTP' });
    }

    if (user.otp_attempts >= MAX_OTP_ATTEMPTS) {
      return res
        .status(429)
        .json({ error: 'Too many failed attempts. Please request a new OTP.' });
    }

    if (user.otp_expired) {
      return res.status(400).json({ error: 'OTP expired. Please request a new OTP.' });
    }

    if (submittedOtp !== user.otp_code) {
      await pool.query(
        'UPDATE users SET otp_attempts = otp_attempts + 1 WHERE id = $1',
        [user.id]
      );
      return res.status(400).json({ error: 'Invalid OTP' });
    }

    await pool.query(
      `UPDATE users
       SET is_verified = TRUE, otp_code = NULL, otp_expires_at = NULL, otp_attempts = 0
       WHERE id = $1`,
      [user.id]
    );

    const token = signToken(user);

    return res.status(200).json({
      token,
      user: { id: user.id, email: user.email },
    });
  } catch (err) {
    console.error('Verify OTP error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/auth/resend-otp', async (req, res) => {
  try {
    const { email } = req.body || {};

    if (typeof email !== 'string') {
      return res.status(400).json({ error: 'Email is required' });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const otp = generateOtp();

    const { rows } = await pool.query(
      `UPDATE users
       SET otp_code = $1, otp_expires_at = NOW() + INTERVAL '5 minutes', otp_attempts = 0
       WHERE email = $2 AND is_verified = FALSE
       RETURNING email`,
      [otp, normalizedEmail]
    );

    if (rows.length > 0) {
      try {
        await sendOtpEmail(rows[0].email, otp);
      } catch (mailErr) {
        console.error('Resend OTP email error:', mailErr);
        return res.status(500).json({ error: 'Failed to send OTP email. Please try again.' });
      }
    }

    // Generic response so account existence is not revealed.
    return res
      .status(200)
      .json({ message: 'If the account exists and is unverified, a new OTP has been sent' });
  } catch (err) {
    console.error('Resend OTP error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};

    if (typeof email !== 'string' || typeof password !== 'string') {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const normalizedEmail = email.trim().toLowerCase();

    const { rows } = await pool.query(
      'SELECT id, email, password_hash, is_verified FROM users WHERE email = $1',
      [normalizedEmail]
    );

    const record = rows[0];
    const isMatch = await bcrypt.compare(
      password,
      record ? record.password_hash : DUMMY_HASH
    );

    if (!record || !isMatch) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    if (!record.is_verified) {
      return res.status(403).json({ error: 'Please verify your email OTP first' });
    }

    const user = { id: record.id, email: record.email };
    const token = signToken(user);

    return res.status(200).json({ token, user });
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// ---------- Protected Routes ----------

app.get('/api/dashboard', verifyToken, async (req, res) => {
  try {
    const userId = req.user.user_id;

    const [messagesResult, tasksResult] = await Promise.all([
      pool.query(
        `SELECT id, external_msg_id, source, sender, subject, body_preview,
                status, priority, ai_reason, received_at
         FROM messages
         WHERE user_id = $1
         ORDER BY received_at DESC`,
        [userId]
      ),
      pool.query(
        `SELECT id, message_id, title, due_date, is_completed, created_at
         FROM tasks
         WHERE user_id = $1
         ORDER BY is_completed ASC, due_date ASC NULLS LAST, created_at DESC`,
        [userId]
      ),
    ]);

    return res.status(200).json({
      messages: messagesResult.rows,
      tasks: tasksResult.rows,
    });
  } catch (err) {
    console.error('Dashboard error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// ---------- Webhook Routes ----------

app.post('/api/webhooks/ingest', async (req, res) => {
  try {
    // Guard 1: Webhook secret
    if (!secretsMatch(req.headers['x-webhook-secret'])) {
      return res.status(401).json({ error: 'Invalid webhook secret' });
    }

    // Guard 2: Input & source validation
    const { user_email, external_msg_id, source, sender, subject, body_preview } =
      req.body || {};

    if (
      !isNonEmptyString(user_email) ||
      !isNonEmptyString(external_msg_id) ||
      !isNonEmptyString(source) ||
      !isNonEmptyString(sender)
    ) {
      return res.status(400).json({
        error: 'user_email, external_msg_id, source, and sender are required',
      });
    }

    if (!VALID_SOURCES.includes(source)) {
      return res.status(400).json({
        error: `source must be one of: ${VALID_SOURCES.join(', ')}`,
      });
    }

    if (
      (subject != null && typeof subject !== 'string') ||
      (body_preview != null && typeof body_preview !== 'string')
    ) {
      return res.status(400).json({ error: 'subject and body_preview must be strings' });
    }

    // Guard 3: Verified user lookup
    const normalizedEmail = user_email.trim().toLowerCase();

    const userResult = await pool.query(
      'SELECT id, is_verified FROM users WHERE email = $1',
      [normalizedEmail]
    );

    const user = userResult.rows[0];

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (!user.is_verified) {
      return res.status(403).json({ error: 'User email is not verified' });
    }

    // Guard 4: Idempotency shield
    const { rows } = await pool.query(
      `INSERT INTO messages (user_id, external_msg_id, source, sender, subject, body_preview, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'queued')
       ON CONFLICT (external_msg_id) DO NOTHING
       RETURNING id`,
      [
        user.id,
        external_msg_id.trim(),
        source,
        sender,
        subject ?? null,
        body_preview ?? null,
      ]
    );

    if (rows.length === 0) {
      return res
        .status(200)
        .json({ status: 'duplicate_ignored', message: 'Message already ingested' });
    }

    return res.status(201).json({ status: 'queued', message_id: rows[0].id });
  } catch (err) {
    console.error('Webhook ingest error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

app.post('/api/webhooks/github', async (req, res) => {
  try {
    // 1. Signature verification
    if (!verifyGithubSignature(req)) {
      return res.status(401).json({ error: 'Invalid GitHub signature' });
    }

    // 2. Verified user lookup
    const userEmail = req.query.user_email;

    if (!isNonEmptyString(userEmail)) {
      return res.status(400).json({ error: 'user_email query parameter is required' });
    }

    const userResult = await pool.query(
      'SELECT id, is_verified FROM users WHERE email = $1',
      [userEmail.trim().toLowerCase()]
    );

    const user = userResult.rows[0];

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (!user.is_verified) {
      return res.status(403).json({ error: 'User email is not verified' });
    }

    // 3. Translate the GitHub payload
    const event = req.headers['x-github-event'];

    if (event === 'ping') {
      return res.status(200).json({ message: 'GitHub webhook connected!' });
    }

    const body = req.body || {};
    const item = body.issue || body.pull_request;

    if (!item) {
      return res.status(200).json({ message: 'Event ignored' });
    }

    const externalMsgId = 'gh_' + (item.id || Date.now());
    const sender = item.user?.login || 'github';
    const subject = `[${body.repository?.name || 'unknown'}] ${body.action}: ${item.title || '(no title)'}`;
    const bodyPreview = (item.body || '').slice(0, 300);

    const { rows } = await pool.query(
      `INSERT INTO messages (user_id, external_msg_id, source, sender, subject, body_preview, status)
       VALUES ($1, $2, 'github', $3, $4, $5, 'queued')
       ON CONFLICT (external_msg_id) DO NOTHING
       RETURNING id`,
      [user.id, externalMsgId, sender, subject, bodyPreview]
    );

    if (rows.length === 0) {
      return res.status(200).json({ status: 'duplicate_ignored' });
    }

    return res.status(201).json({ status: 'queued', message_id: rows[0].id });
  } catch (err) {
    console.error('GitHub webhook error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// ---------- Google OAuth & Gmail Sync Routes ----------

app.get('/api/oauth/gmail/connect', (req, res) => {
  if (!GOOGLE_CONFIGURED) {
    return res.status(500).json({ error: 'Google OAuth is not configured' });
  }

  const { token } = req.query;

  if (!isNonEmptyString(token)) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  let decoded;
  try {
    decoded = jwt.verify(token, JWT_SECRET);
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }

  // Signed, short-lived state carrying the user_id (protects the callback from forgery).
  const state = jwt.sign({ user_id: decoded.user_id }, OAUTH_STATE_SECRET, {
    expiresIn: '10m',
  });

  const params = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: GOOGLE_REDIRECT_URI,
    response_type: 'code',
    scope: GMAIL_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    state,
  });

  return res.redirect(`${GOOGLE_AUTH_URL}?${params.toString()}`);
});

app.get('/api/oauth/gmail/callback', async (req, res) => {
  try {
    if (!GOOGLE_CONFIGURED) {
      return res.status(500).send('<h2>Google OAuth is not configured.</h2>');
    }

    const { code, state, error } = req.query;

    if (error) {
      return res
        .status(400)
        .send('<h2>Gmail connection was cancelled or denied. Please try again.</h2>');
    }

    if (!isNonEmptyString(code) || !isNonEmptyString(state)) {
      return res.status(400).send('<h2>Invalid connection request. Please try again.</h2>');
    }

    let userId;
    try {
      userId = jwt.verify(state, OAUTH_STATE_SECRET).user_id;
    } catch (err) {
      return res
        .status(400)
        .send('<h2>Connection request expired or invalid. Please try again.</h2>');
    }

    const tokens = await googleTokenRequest({
      code,
      redirect_uri: GOOGLE_REDIRECT_URI,
      grant_type: 'authorization_code',
    });

    const profile = await googleApiGet(GOOGLE_USERINFO_URL, tokens.access_token);

    if (!profile.email) {
      throw new Error('Google did not return an email address');
    }

    const expiresAt = new Date(Date.now() + (tokens.expires_in || 3600) * 1000);

    await pool.query(
      `INSERT INTO connected_accounts (user_id, provider, account_email, access_token, refresh_token, expires_at)
       VALUES ($1, 'gmail', $2, $3, $4, $5)
       ON CONFLICT (user_id, provider, account_email) DO UPDATE SET
         access_token = EXCLUDED.access_token,
         refresh_token = COALESCE(EXCLUDED.refresh_token, connected_accounts.refresh_token),
         expires_at = EXCLUDED.expires_at`,
      [userId, profile.email.toLowerCase(), tokens.access_token, tokens.refresh_token || null, expiresAt]
    );

    return res
      .status(200)
      .send('<h2>Gmail Connected! You can close this tab and sync your inbox.</h2>');
  } catch (err) {
    console.error('Gmail OAuth callback error:', err);
    return res
      .status(500)
      .send('<h2>Something went wrong connecting Gmail. Please try again.</h2>');
  }
});

app.post('/api/sync/gmail', verifyToken, async (req, res) => {
  try {
    if (!GOOGLE_CONFIGURED) {
      return res.status(500).json({ error: 'Google OAuth is not configured' });
    }

    const userId = req.user.user_id;

    const { rows: accounts } = await pool.query(
      `SELECT id, account_email, refresh_token
       FROM connected_accounts
       WHERE user_id = $1 AND provider = 'gmail'`,
      [userId]
    );

    let syncedCount = 0;
    let failedAccounts = 0;

    for (const account of accounts) {
      try {
        if (!account.refresh_token) {
          throw new Error('No refresh token stored for this account');
        }

        const tokens = await googleTokenRequest({
          refresh_token: account.refresh_token,
          grant_type: 'refresh_token',
        });
        const accessToken = tokens.access_token;

        const list = await googleApiGet(`${GMAIL_API_URL}/messages?maxResults=5`, accessToken);

        const details = await Promise.all(
          (list.messages || []).map((m) =>
            googleApiGet(
              `${GMAIL_API_URL}/messages/${encodeURIComponent(m.id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`,
              accessToken
            )
          )
        );

        for (const msg of details) {
          const headers = msg.payload?.headers;

          const { rows } = await pool.query(
            `INSERT INTO messages (user_id, external_msg_id, source, sender, subject, body_preview, status)
             VALUES ($1, $2, 'gmail', $3, $4, $5, 'queued')
             ON CONFLICT (external_msg_id) DO NOTHING
             RETURNING id`,
            [
              userId,
              'gmail_' + msg.id,
              getHeader(headers, 'From') || 'unknown',
              getHeader(headers, 'Subject') || null,
              msg.snippet || null,
            ]
          );

          if (rows.length > 0) syncedCount++;
        }
      } catch (accountErr) {
        failedAccounts++;
        console.error(`Gmail sync failed for ${account.account_email}:`, accountErr);
      }
    }

    const result = { synced_count: syncedCount };
    if (failedAccounts > 0) result.failed_accounts = failedAccounts;

    return res.status(200).json(result);
  } catch (err) {
    console.error('Gmail sync error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// ---------- Start ----------

app.listen(PORT, () => {
  console.log(`PulseDesk backend running on port ${PORT}`);
});
