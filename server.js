const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 5500;
const DB_PATH = path.join(__dirname, 'data.json');

app.use(express.json());
app.use(express.static(__dirname));

app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.get('/login', (req, res) => res.sendFile(path.join(__dirname, 'login.html')));
app.get('/dashboard', (req, res) => res.sendFile(path.join(__dirname, 'dashboard.html')));

app.get('/index.html', (req, res) => res.redirect(301, '/'));
app.get('/login.html', (req, res) => res.redirect(301, '/login'));
app.get('/dashboard.html', (req, res) => res.redirect(301, '/dashboard'));

function readDb() {
  if (!fs.existsSync(DB_PATH)) {
    const initial = { users: {}, sessions: {} };
    fs.writeFileSync(DB_PATH, JSON.stringify(initial, null, 2));
    return initial;
  }
  return JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
}

function writeDb(db) {
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
}

function auth(req, res, next) {
  const token = req.headers.authorization?.replace('Bearer ', '').trim();
  if (!token) return res.status(401).json({ error: 'Missing auth token' });
  const db = readDb();
  const email = db.sessions[token];
  if (!email || !db.users[email]) return res.status(401).json({ error: 'Invalid auth token' });
  req.userEmail = email;
  req.db = db;
  next();
}

function makeDemoProfile() {
  const now = Date.now();
  const day = 86400000;
  return {
    firstName: 'Margaret',
    lastName: 'Johnson',
    email: 'demo@assistgo.com',
    phone: '(609) 555-0182',
    dob: '1948-03-15',
    role: 'rider',
    wheelchair: true,
    walker: false,
    oxygen: false,
    driverAssist: true,
    emergencyName: 'David Johnson',
    emergencyPhone: '(609) 555-0183',
    emergencyRel: 'Son',
    insurance: 'Medicare',
    memberId: 'M-8821930',
    savedPlaces: [
      { name: 'Home', address: '47 Maple St, Trenton, NJ', icon: '🏠' },
      { name: "Dr. Patel's Office", address: 'Princeton Medical Group, Princeton, NJ', icon: '🏥' },
      { name: 'ShopRite', address: 'ShopRite, Hamilton, NJ', icon: '🛒' }
    ],
    notifications: [
      { id: 1, type: 'reminder', text: 'Your ride to Capital Health is tomorrow at 9:30 AM. Driver Carlos M. will pick you up.', time: '2 hours ago', read: false },
      { id: 2, type: 'promo', text: 'Your Medicare plan now covers 8 AssistGo rides per month. Update your billing info to activate.', time: '1 day ago', read: false },
      { id: 3, type: 'completed', text: 'Ride to Princeton Medical Group completed. Please rate your experience.', time: '2 days ago', read: true }
    ],
    rides: [
      { id: 'R001', status: 'upcoming', from: '47 Maple St, Trenton, NJ', to: 'Capital Health Medical Center, Trenton, NJ', date: new Date(now + day).toISOString(), time: '09:30', driver: 'Carlos M.', driverRating: 4.9, vehicle: 'Toyota Sienna (WAV)', plate: 'NJ X12 3Y4', wheelchair: true, assistance: true, price: 18.50, purpose: 'Medical Appointment' },
      { id: 'R002', status: 'upcoming', from: '47 Maple St, Trenton, NJ', to: 'ShopRite, Hamilton, NJ', date: new Date(now + 3 * day).toISOString(), time: '13:00', driver: null, vehicle: null, wheelchair: false, assistance: true, price: 12.00, purpose: 'Grocery Shopping' },
      { id: 'R003', status: 'completed', from: '47 Maple St, Trenton, NJ', to: 'Princeton Medical Group, Princeton, NJ', date: new Date(now - 2 * day).toISOString(), time: '10:00', driver: 'Aisha K.', driverRating: 5.0, vehicle: 'Honda Odyssey (WAV)', plate: 'NJ AB7 9CD', wheelchair: true, assistance: true, price: 24.75, purpose: 'Physical Therapy', rating: 5 }
    ]
  };
}

app.post('/api/auth/register', (req, res) => {
  const { firstName, lastName, email, phone, dob, role, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: 'Email and password required' });
  const db = readDb();
  const normalized = email.trim().toLowerCase();
  if (db.users[normalized]) return res.status(409).json({ error: 'User already exists' });

  db.users[normalized] = {
    firstName: firstName || '',
    lastName: lastName || '',
    email: normalized,
    phone: phone || '',
    dob: dob || '',
    role: role || 'rider',
    password,
    wheelchair: false,
    walker: false,
    oxygen: false,
    driverAssist: false,
    emergencyName: '',
    emergencyPhone: '',
    emergencyRel: '',
    insurance: '',
    memberId: '',
    savedPlaces: [{ name: 'Home', address: '', icon: '🏠' }],
    notifications: [{ id: Date.now(), type: 'welcome', text: 'Welcome to AssistGo! Book your first ride below.', time: 'Just now', read: false }],
    rides: []
  };
  const token = crypto.randomUUID();
  db.sessions[token] = normalized;
  writeDb(db);
  return res.json({ token });
});

app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body || {};
  const db = readDb();
  const normalized = (email || '').trim().toLowerCase();
  const user = db.users[normalized];
  if (!user || user.password !== password) return res.status(401).json({ error: 'Invalid credentials' });
  const token = crypto.randomUUID();
  db.sessions[token] = normalized;
  writeDb(db);
  return res.json({ token });
});

app.post('/api/auth/demo', (req, res) => {
  const db = readDb();
  const email = 'demo@assistgo.com';
  if (!db.users[email]) db.users[email] = { ...makeDemoProfile(), password: 'demo123' };
  const token = crypto.randomUUID();
  db.sessions[token] = email;
  writeDb(db);
  return res.json({ token });
});

app.post('/api/auth/logout', auth, (req, res) => {
  const token = req.headers.authorization.replace('Bearer ', '').trim();
  delete req.db.sessions[token];
  writeDb(req.db);
  res.json({ ok: true });
});

app.get('/api/users/me', auth, (req, res) => {
  const user = { ...req.db.users[req.userEmail] };
  delete user.password;
  res.json(user);
});

app.put('/api/users/me', auth, (req, res) => {
  const incoming = req.body || {};
  const existing = req.db.users[req.userEmail];
  req.db.users[req.userEmail] = { ...existing, ...incoming, email: req.userEmail, password: existing.password };
  writeDb(req.db);
  const safe = { ...req.db.users[req.userEmail] };
  delete safe.password;
  res.json(safe);
});

app.use((req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Not found' });
  return res.redirect(302, '/');
});

app.listen(PORT, () => {
  console.log(`AssistGo server running on http://localhost:${PORT}`);
});
