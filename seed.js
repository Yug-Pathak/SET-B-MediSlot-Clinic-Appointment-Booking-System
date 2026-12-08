require('dotenv').config();
const mongoose = require('mongoose');
const Doctor = require('./models/Doctor');
const User = require('./models/User');
const bcrypt = require('bcryptjs');
async function seed() {
  await mongoose.connect(process.env.MONGO_URI);
  await Doctor.deleteMany({});
  const doctors = await Doctor.insertMany([
    { name: 'Dr. Asha Rao', specialization: 'Cardiology', consultationFee: 500, isAvailable: true },
    { name: 'Dr. Kabir Shah', specialization: 'Dermatology', consultationFee: 400, isAvailable: true },
    { name: 'Dr. Meera Iyer', specialization: 'Pediatrics', consultationFee: 350, isAvailable: false }
  ]);
  await User.deleteMany({ email: { $in: ['patient@medislot.com', 'doctor@medislot.com'] } });
  await User.create([
    { name: 'Demo Patient', email: 'patient@medislot.com', password: await bcrypt.hash('123456', 10), phone: '9876543210', role: 'patient' },
    { name: 'Demo Doctor', email: 'doctor@medislot.com', password: await bcrypt.hash('123456', 10), phone: '9876543211', role: 'doctor' }
  ]);
  console.log('Seeded 3 doctors');
  await mongoose.disconnect();
}
seed().catch(error => { console.error(error); process.exit(1); });
