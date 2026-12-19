const mongoose = require('mongoose');

// One document = one IT-job preparation topic: a name and a free-text description.
const prepTopicSchema = new mongoose.Schema(
  {
    user:        { type: String, required: true },
    name:        { type: String, required: true, maxlength: 200 },
    description: { type: String, default: '', maxlength: 5000 },
  },
  { timestamps: true }
);

prepTopicSchema.index({ user: 1 });

module.exports = mongoose.model('PrepTopic', prepTopicSchema);
