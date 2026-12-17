const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { Pool } = require('pg');

const PORT = process.env.PORT || 5000;
const JWT_SECRET = process.env.JWT_SECRET;
const SALT_ROUNDS = 10;
const TOKEN_EXPIRY = '7d';

if (!JWT_SECRET) {
  console.error('JWT_SECRET environment variable is required.');
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

const app = express();
app.use(cors());
app.use(express.json());

// ---------- Helpers ----------

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STRONG_PASSWORD_REGEX = /^(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;

// Used to keep login timing similar when the email does not exist.
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', SALT_ROUNDS);

const signToken = (user) =>
  jwt.sign({ user_id: user.id, email: user.email }, JWT_SECRET, {
    expiresIn: TOKEN_EXPIRY,
  });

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

    const { rows } = await pool.query(
      'INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id, email',
      [normalizedEmail, passwordHash]
    );

    const user = rows[0];
    const token = signToken(user);

    return res.status(201).json({ token, user });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Email already registered' });
    }
    console.error('Signup error:', err);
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
      'SELECT id, email, password_hash FROM users WHERE email = $1',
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

// ---------- Start ----------

app.listen(PORT, () => {
  console.log(`PulseDesk backend running on port ${PORT}`);
});
