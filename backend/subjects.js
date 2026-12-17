// The rows of the weekly table. Edit this list to add / remove / rename subjects.
// `id` is stored in MongoDB — don't change an id once you have data for it
// (changing `name` is always safe).
module.exports = [
  { id: 'bangla_language',    name: 'বাংলা ভাষা ও ব্যাকরণ',             group: 'বাংলা' },
  { id: 'bangla_literature',  name: 'বাংলা সাহিত্য',                      group: 'বাংলা' },
  { id: 'english_language',   name: 'ইংরেজি ভাষা ও ব্যাকরণ',             group: 'ইংরেজি' },
  { id: 'english_literature', name: 'ইংরেজি সাহিত্য',                     group: 'ইংরেজি' },
  { id: 'math',               name: 'গাণিতিক যুক্তি',                      group: '' },
  { id: 'mental_ability',     name: 'মানসিক দক্ষতা',                       group: '' },
  { id: 'bangladesh_affairs', name: 'বাংলাদেশ বিষয়াবলি',                  group: '' },
  { id: 'international',      name: 'আন্তর্জাতিক বিষয়াবলি',               group: '' },
  { id: 'science',            name: 'সাধারণ বিজ্ঞান',                      group: '' },
  { id: 'ict',                name: 'কম্পিউটার ও তথ্যপ্রযুক্তি',            group: '' },
  { id: 'geography',          name: 'ভূগোল, পরিবেশ ও দুর্যোগ ব্যবস্থাপনা', group: '' },
  { id: 'ethics',             name: 'নৈতিকতা, মূল্যবোধ ও সুশাসন',           group: '' },
];
