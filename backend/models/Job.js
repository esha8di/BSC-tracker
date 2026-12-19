const mongoose = require('mongoose');

// One document = one job post a person is tracking (IT job section).
const STATUSES = ['saved', 'applied', 'exam', 'interview', 'offer', 'rejected'];

const jobSchema = new mongoose.Schema(
  {
    user:     { type: String, required: true },
    title:    { type: String, required: true, maxlength: 200 },  // position
    company:  { type: String, default: '', maxlength: 200 },
    link:     { type: String, default: '', maxlength: 500 },     // optional http(s) URL of the post
    deadline: { type: String, default: '' },                     // '' or YYYY-MM-DD
    status:   { type: String, enum: STATUSES, default: 'saved' },
    note:     { type: String, default: '', maxlength: 2000 },
  },
  { timestamps: true }
);

jobSchema.index({ user: 1 });

module.exports = mongoose.model('Job', jobSchema);
module.exports.STATUSES = STATUSES;
