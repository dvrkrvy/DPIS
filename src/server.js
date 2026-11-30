require('dotenv').config();
const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
const connectDB = require('./config/db');
const { startNotificationScheduler } = require('./services/notification.service');
const authRoutes = require('./routes/auth.routes');
const userRoutes = require('./routes/user.routes');
const adminRoutes = require('./routes/admin.routes');
const doctorRoutes = require('./routes/doctor.routes');
const appointmentRoutes = require('./routes/appointment.routes');
const googleRoutes = require('./routes/google.routes');
const messageRoutes = require('./routes/message.routes');
const profileRoutes = require('./routes/profile.routes');
const notificationRoutes = require('./routes/notification.routes');

const app = express();
app.set('trust proxy', 1);

app.use(
    cors({
        origin: true,
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization'],
    })
);
app.use(express.json({ limit: '5mb' }));
app.use('/api/auth', authRoutes);
app.use('/api/user', userRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/doctor', doctorRoutes);
app.use('/api/appointments', appointmentRoutes);
app.use('/api/google', googleRoutes);
app.use('/api/messages', messageRoutes);
app.use('/api/profile', profileRoutes);
app.use('/api/notifications', notificationRoutes);

if (!process.env.JWT_SECRET) {
    console.error('[DPIS Startup Warning] JWT_SECRET is not set — login/auth tokens will fail until configured.');
}

connectDB();
startNotificationScheduler();

app.get('/', (req, res) => {
    res.json({
        status: 'ok',
        service: 'DPIS API',
        dbConnected: mongoose.connection.readyState === 1,
    });
});

app.get('/health', (req, res) => {
    res.json({
        status: 'ok',
        message: 'DPIS Backend is running',
        dbConnected: mongoose.connection.readyState === 1,
    });
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});