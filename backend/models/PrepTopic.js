const mongoose = require('mongoose');

// One document = one IT-job preparation topic: name, free-text description, date and done status.
const prepTopicSchema = new mongoose.Schema(
  {
    user:        { type: String, required: true },
    name:        { type: String, required: true, maxlength: 200 },
    description: { type: String, default: '', maxlength: 5000 },
    date:        { type: String, default: '' },                                  // YYYY-MM-DD (local); old docs: '' -> use createdAt
    status:      { type: String, enum: ['done', 'pending'], default: 'pending' }, // green / red
  },
  { timestamps: true }
);

prepTopicSchema.index({ user: 1 });

module.exports = mongoose.model('PrepTopic', prepTopicSchema);
