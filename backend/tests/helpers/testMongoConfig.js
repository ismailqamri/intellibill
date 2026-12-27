const { randomUUID } = require('node:crypto');

function testMongoConfig(suite) {
  const uri = process.env.TEST_MONGODB_URI;
  if (!uri) {
    throw new Error('TEST_MONGODB_URI is required. Configure a disposable local test replica set as described in the repository README (Backend tests).');
  }

  const invalidTarget = () => new Error('TEST_MONGODB_URI must target the dedicated loopback replica set and test database described in the repository README (Backend tests).');
  let parsed;
  try {
    parsed = new URL(uri);
  } catch {
    throw invalidTarget();
  }
  if (parsed.href !== uri || parsed.protocol !== 'mongodb:' ||
      parsed.hostname !== '127.0.0.1' || parsed.port !== '27146' ||
      parsed.pathname !== '/intellibill_integration_test' || parsed.search !== '?replicaSet=legacyTest' ||
      parsed.username || parsed.password || parsed.hash) {
    throw invalidTarget();
  }

  // Give each suite and run a fresh database, including when Node runs suites in parallel.
  const dbName = `intellibill_test_${suite}_${randomUUID().replaceAll('-', '')}`;
  return { uri, dbName };
}

module.exports = { testMongoConfig };
