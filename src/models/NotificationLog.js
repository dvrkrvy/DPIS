const mongoose = require('mongoose');

const notificationLogSchema = new mongoose.Schema(
    {
        recipientId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'UserIdentity',
            required: true,
            index: true,
        },
        anonymousId: {
            type: String,
            default: '',
        },
        channel: {
            type: String,
            enum: ['EMAIL', 'TELEGRAM', 'BROWSER_PUSH'],
            required: true,
        },
        category: {
            type: String,
            enum: [
                'MESSAGE',
                'SESSION_BOOKED',
                'SESSION_RESCHEDULED',
                'SESSION_CANCELLED',
                'SESSION_REMINDER',
                'MEETING_LIVE',
                'TEST',
            ],
            required: true,
        },
        recipientTarget: {
            type: String,
            default: '',
        },
        title: {
            type: String,
            default: '',
        },
        messageBody: {
            type: String,
            required: true,
            maxlength: 1000,
        },
        status: {
            type: String,
            enum: ['SENT', 'FAILED', 'SKIPPED_NOT_CONFIGURED', 'SKIPPED_DISABLED', 'SKIPPED_USER_ONLINE'],
            required: true,
        },
        providerMessageId: {
            type: String,
            default: '',
        },
        error: {
            type: String,
            default: '',
        },
    },
    { timestamps: true }
);

notificationLogSchema.index({ recipientId: 1, createdAt: -1 });

module.exports = mongoose.model('NotificationLog', notificationLogSchema);
