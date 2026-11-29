const User = require("../models/User");
const { objectId } = require("./validation");
function createVerifyOwner({ UserModel = User } = {}) {
    return async function verifyProcurementOwner(req, res, next) {
        let id;
        try {
            id = objectId(req.user?.id, "Authenticated user ID");
        }
        catch {
            return res.status(401).json({ success: false, code: "INVALID_IDENTITY", message: "A valid authenticated user is required." });
        }
        try {
            const user = await UserModel.findById(id).select("_id").maxTimeMS(3000).lean();
            if (!user)
                return res.status(401).json({ success: false, code: "USER_NOT_FOUND", message: "Authenticated user no longer exists." });
            req.procurementOwnerId = user._id;
            next();
        }
        catch {
            return res.status(503).json({ success: false, code: "IDENTITY_UNAVAILABLE", message: "Could not verify the authenticated owner." });
        }
    };
}
module.exports = { createVerifyOwner };
