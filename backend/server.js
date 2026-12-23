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

// ---------- Start ----------

app.listen(PORT, () => {
  console.log(`PulseDesk backend running on port ${PORT}`);
});
