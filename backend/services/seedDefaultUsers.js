const bcrypt = require("bcryptjs");
const User = require("../models/User");

const DEFAULT_USERS = Object.freeze([
  Object.freeze({
    name: process.env.SEED_ADMIN_NAME || "IntelliBill Admin",
    email: (process.env.SEED_ADMIN_EMAIL || "admin@intellibill.local").trim().toLowerCase(),
    password: process.env.SEED_ADMIN_PASSWORD || "Admin@1234",
    role: "admin",
  }),
  Object.freeze({
    name: process.env.SEED_MANAGER_NAME || "IntelliBill Manager",
    email: (process.env.SEED_MANAGER_EMAIL || "manager@intellibill.local").trim().toLowerCase(),
    password: process.env.SEED_MANAGER_PASSWORD || "Manager@1234",
    role: "manager",
  }),
  Object.freeze({
    name: process.env.SEED_STAFF_NAME || "IntelliBill Staff",
    email: (process.env.SEED_STAFF_EMAIL || "staff@intellibill.local").trim().toLowerCase(),
    password: process.env.SEED_STAFF_PASSWORD || "Staff@1234",
    role: "staff",
  }),
]);

async function ensureDefaultUsers({
  UserModel = User,
  resetPasswords = false,
  hashPassword = (plain) => bcrypt.hash(plain, 10),
  users = DEFAULT_USERS,
} = {}) {
  const usersByRole = {};
  const created = [];
  const existing = [];

  for (const spec of users) {
    const normalizedEmail = String(spec.email).trim().toLowerCase();
    let user = await UserModel.findOne({ email: normalizedEmail });

    if (!user) {
      const hashedPassword = await hashPassword(spec.password);
      user = await UserModel.create({
        name: spec.name,
        email: normalizedEmail,
        password: hashedPassword,
        role: spec.role,
        isActive: true,
      });
      created.push(normalizedEmail);
    } else {
      let dirty = false;
      if (resetPasswords) {
        user.name = spec.name;
        user.role = spec.role;
        user.isActive = true;
        user.password = await hashPassword(spec.password);
        dirty = true;
      } else {
        if (!user.role) {
          user.role = spec.role;
          dirty = true;
        }
        if (user.isActive === undefined) {
          user.isActive = true;
          dirty = true;
        }
      }
      if (dirty && typeof user.save === "function") {
        await user.save();
      }
      existing.push(normalizedEmail);
    }

    usersByRole[spec.role] = user;
  }

  return { usersByRole, created, existing };
}

module.exports = {
  DEFAULT_USERS,
  ensureDefaultUsers,
};
