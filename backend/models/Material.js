const mongoose = require('mongoose');

// One document = one study material (book, PDF, video, notes…) in a person's subject list.
const materialSchema = new mongoose.Schema(
  {
    user:    { type: String, required: true },
    subject: { type: String, required: true },
    name:    { type: String, required: true, maxlength: 200 },
    link:    { type: String, default: '', maxlength: 500 },                  // optional http(s) URL
    status:  { type: String, enum: ['done', 'pending'], default: 'pending' }, // green / red
  },
  { timestamps: true }
);

materialSchema.index({ user: 1, subject: 1 });

module.exports = mongoose.model('Material', materialSchema);
