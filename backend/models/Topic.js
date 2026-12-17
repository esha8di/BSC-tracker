const mongoose = require('mongoose');

// One document = one completed topic in a person's subject list.
// Filled automatically from the weekly table, and editable on its own.
const topicSchema = new mongoose.Schema(
  {
    user:    { type: String, required: true },
    subject: { type: String, required: true },
    name:    { type: String, required: true, maxlength: 200 },
    date:    { type: String, match: /^\d{4}-\d{2}-\d{2}$/ }, // first studied
    status:  { type: String, enum: ['done', 'pending'], default: 'pending' }, // green / red
  },
  { timestamps: true }
);

topicSchema.index({ user: 1, subject: 1, name: 1 }, { unique: true });

module.exports = mongoose.model('Topic', topicSchema);
