module.exports=[{
  files:["**/*.js"],
  languageOptions:{ecmaVersion:2022,sourceType:"commonjs",globals:{console:"readonly",process:"readonly",Buffer:"readonly",fetch:"readonly",setImmediate:"readonly"}},
  rules:{"no-unused-vars":["error",{argsIgnorePattern:"^_",caughtErrors:"none"}],"no-undef":"error","eqeqeq":"error","no-unreachable":"error"}
}];
