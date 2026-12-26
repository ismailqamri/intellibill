const mongoose = require('mongoose');

// Retain the pre-existing shared access policy for pre-ownership purchase data.
// Never claim/reassign documents or expose an explicitly foreign owner, including
// older ownerId/userId aliases. A conflicting explicit claim also denies access.
function legacyPurchaseScope(owner) {
  if (!mongoose.isValidObjectId(owner)) throw Object.assign(new Error('Not authorized'), { status: 401 });
  const values = [new mongoose.Types.ObjectId(String(owner)), String(owner)];
  return {
    $and: ['user', 'userId', 'ownerId'].map(field => ({
      $or: [{ [field]: { $exists: false } }, { [field]: null }, { [field]: { $in: values } }],
    })),
  };
}
module.exports = { legacyPurchaseScope };
