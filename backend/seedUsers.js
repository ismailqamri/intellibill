require("dotenv").config();
const mongoose = require("mongoose");
const { DEFAULT_USERS, ensureDefaultUsers } = require("./services/seedDefaultUsers");

async function main() {
  if (!process.env.MONGODB_URI) {
    console.error("❌ MONGODB_URI not found in backend/.env");
    process.exit(1);
  }

  const resetPasswords = process.argv.includes("--reset");
  await mongoose.connect(process.env.MONGODB_URI);
  const { created, existing } = await ensureDefaultUsers({ resetPasswords });

  console.log(
    `✅ Default RBAC accounts ready (${created.length} created, ${existing.length} existing${resetPasswords ? ", passwords reset" : ""}):`
  );
  for (const u of DEFAULT_USERS) {
    console.log(`  • ${u.role.toUpperCase().padEnd(8)} | Email: ${u.email.padEnd(27)} | Password: ${u.password}`);
  }

  await mongoose.disconnect();
  process.exit(0);
}

main().catch((err) => {
  console.error("❌ User seeding failed:", err);
  process.exit(1);
});
