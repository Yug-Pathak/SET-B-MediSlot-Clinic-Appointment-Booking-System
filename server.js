require('dotenv').config();
const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
const requestLogger = require('./middleware/requestLogger');
require('./listeners/reminderListener');

const app = express();
app.use(cors());
app.use(express.json());
app.use(requestLogger);

async function start() {
  try {
    await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 2500 });
    console.log('MongoDB connected');
    app.use('/api/v1', require('./routes'));
    registerFinalHandlers();
    listen('MediSlot API');
  } catch (error) {
    console.warn(`MongoDB unavailable (${error.message}); starting local demo API.`);
    app.use('/api/v1', createDemoRouter());
    registerFinalHandlers();
    listen('MediSlot demo API');
  }
}

function registerFinalHandlers() {
  app.use((req, res) => res.status(404).json({ success: false, message: 'Route not found' }));
  app.use((error, req, res, next) => {
    if (error?.code === 11000) {
      return res.status(409).json({ success: false, message: 'A record with that value already exists' });
    }
    if (error?.name === 'ValidationError') {
      return res.status(400).json({ success: false, message: 'Validation failed', errors: Object.values(error.errors).map(e => e.message) });
    }
    if (error?.name === 'CastError') {
      return res.status(400).json({ success: false, message: 'Invalid ID format' });
    }
    console.error(error);
    res.status(error.status || 500).json({ success: false, message: error.message || 'Internal server error' });
  });
}

function listen(label) {
  app.listen(process.env.PORT || 5000, () => {
    console.log(`${label} running on port ${process.env.PORT || 5000}`);
  });
}

function createDemoRouter() {
  const express = require('express');
  const jwt = require('jsonwebtoken');
  const NodeCache = require('node-cache');
  const router = express.Router();
  const doctorCache = new NodeCache({ stdTTL: 60 });
  const appointmentEvents = require('./events/appointmentEvents');
  const patient = { id: 'demo-patient', name: 'Demo Patient', email: 'patient@medislot.com', role: 'patient' };
  const doctorUser = { id: 'demo-doctor-user', name: 'Demo Doctor', email: 'doctor@medislot.com', role: 'doctor' };
  const doctors = [
    { _id: 'demo-doctor-1', name: 'Dr. Asha Rao', specialization: 'Cardiology', consultationFee: 500, isAvailable: true },
    { _id: 'demo-doctor-2', name: 'Dr. Kabir Shah', specialization: 'Dermatology', consultationFee: 400, isAvailable: true },
    { _id: 'demo-doctor-3', name: 'Dr. Meera Iyer', specialization: 'Pediatrics', consultationFee: 350, isAvailable: false }
  ];
  const appointments = [];
  const secret = process.env.JWT_SECRET || 'local-demo-only-secret';

  router.post('/auth/login', (req, res) => {
    const account = req.body.email === patient.email ? patient
      : req.body.email === doctorUser.email ? doctorUser : null;
    if (!account || req.body.password !== '123456') {
      return res.status(401).json({ success: false, message: 'Use patient@medislot.com or doctor@medislot.com with password 123456' });
    }
    const token = jwt.sign({ id: account.id, role: account.role }, secret, { expiresIn: '1h' });
    res.json({ success: true, token, user: account });
  });

  router.post('/auth/register', (req, res) => {
    res.status(201).json({ success: true, message: 'Demo registration is unavailable; use the seeded demo account.' });
  });

  router.get('/doctors', (req, res) => {
    const cachedDoctors = doctorCache.get('doctors:all');
    res.set('X-Cache', cachedDoctors ? 'HIT' : 'MISS');
    if (cachedDoctors) return res.json({ success: true, doctors: cachedDoctors });
    doctorCache.set('doctors:all', doctors);
    res.json({ success: true, doctors });
  });

  router.patch('/doctors/:id', authenticate, authorizeDemo('doctor'), (req, res) => {
    const doctor = doctors.find(item => item._id === req.params.id);
    if (!doctor) return res.status(404).json({ success: false, message: 'Doctor not found' });
    doctor.isAvailable = Boolean(req.body.isAvailable);
    doctorCache.del('doctors:all');
    res.json({ success: true, doctor });
  });

  router.get('/appointments/my', authenticate, authorizeDemo('patient'), (req, res) => {
    res.json({ success: true, appointments: appointments.filter(item => item.patientId === req.user.id) });
  });

  router.post('/appointments', authenticate, authorizeDemo('patient'), (req, res) => {
    const allowedSlots = ['09:00', '09:30', '10:00', '10:30', '11:00', '11:30', '12:00', '12:30'];
    const requestedDate = new Date(req.body.date);
    const today = new Date();
    requestedDate.setUTCHours(0, 0, 0, 0);
    today.setUTCHours(0, 0, 0, 0);
    if (typeof req.body.date !== 'string' || Number.isNaN(requestedDate.getTime()) || requestedDate < today) {
      return res.status(400).json({ success: false, message: 'Date must be today or later' });
    }
    if (!allowedSlots.includes(req.body.timeSlot) || !['in-person', 'video'].includes(req.body.visitType || 'in-person')) {
      return res.status(400).json({ success: false, message: 'Invalid time slot or visit type' });
    }
    const doctor = doctors.find(item => item._id === req.body.doctorId);
    if (!doctor || !doctor.isAvailable) return res.status(400).json({ success: false, message: 'Doctor is unavailable' });
    const date = new Date(`${req.body.date.slice(0, 10)}T00:00:00.000Z`);
    const sameDay = value => new Date(value).toISOString().slice(0, 10) === date.toISOString().slice(0, 10);
    if (appointments.some(item => item.doctorId._id === doctor._id && sameDay(item.date) && item.timeSlot === req.body.timeSlot && item.status !== 'cancelled')) {
      return res.status(409).json({ success: false, message: 'This slot is already taken' });
    }
    const appointment = {
      _id: `demo-${Date.now()}`,
      appointmentNo: `MS${Date.now()}${Math.floor(100 + Math.random() * 900)}`,
      patientId: req.user.id,
      doctorId: doctor,
      date,
      timeSlot: req.body.timeSlot,
      visitType: req.body.visitType || 'in-person',
      fee: req.body.visitType === 'video' ? Math.round(doctor.consultationFee * 0.8) : doctor.consultationFee,
      status: 'booked'
    };
    appointments.push(appointment);
    appointmentEvents.emit('appointment-booked', {
      appointmentNo: appointment.appointmentNo,
      doctorName: doctor.name,
      date: appointment.date,
      timeSlot: appointment.timeSlot
    });
    res.status(201).json({ success: true, appointment });
  });

  router.patch('/appointments/:id/cancel', authenticate, authorizeDemo('patient'), (req, res) => {
    const appointment = appointments.find(item => item._id === req.params.id);
    if (!appointment) return res.status(404).json({ success: false, message: 'Appointment not found' });
    if (appointment.patientId !== req.user.id) return res.status(403).json({ success: false, message: 'Forbidden' });
    if (appointment.status !== 'booked') return res.status(400).json({ success: false, message: 'Only booked appointments can be cancelled' });
    appointment.status = 'cancelled';
    res.json({ success: true, appointment });
  });

  router.patch('/appointments/:id/status', authenticate, authorizeDemo('doctor'), (req, res) => {
    const appointment = appointments.find(item => item._id === req.params.id);
    if (!appointment) return res.status(404).json({ success: false, message: 'Appointment not found' });
    const sequence = ['booked', 'checked-in', 'in-consultation', 'completed'];
    const current = sequence.indexOf(appointment.status);
    if (sequence[current + 1] !== req.body.status) {
      return res.status(400).json({ success: false, message: 'Appointment status must move forward one step only' });
    }
    appointment.status = req.body.status;
    res.json({ success: true, appointment });
  });

  function authenticate(req, res, next) {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/, '');
    try {
      if (!token) throw new Error('Missing token');
      req.user = jwt.verify(token, secret);
      next();
    } catch {
      res.status(401).json({ success: false, message: 'Invalid or missing token' });
    }
  }

  function authorizeDemo(role) {
    return (req, res, next) => {
      if (req.user.role !== role) return res.status(403).json({ success: false, message: 'Forbidden' });
      next();
    };
  }

  return router;
}

start().catch(error => { console.error('Startup failed:', error.message); process.exit(1); });
