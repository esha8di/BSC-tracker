const mongoose = require('mongoose');

// One document = what one person studied for one subject on one day (weekly table cell).
const entrySchema = new mongoose.Schema(
  {
    user:    { type: String, required: true },
    date:    { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ }, // YYYY-MM-DD
    subject: { type: String, required: true },
    topic:   { type: String, required: true, maxlength: 1000 },
  },
  { timestamps: true }
);

entrySchema.index({ user: 1, date: 1, subject: 1 }, { unique: true });

module.exports = mongoose.model('Entry', entrySchema);
