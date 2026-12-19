const fs = require("node:fs");
const { randomBytes } = require("node:crypto");
function createKey() {
  return "md_" + randomBytes(24).toString("hex");
}
function localKey(file, storage, platform = process.platform) {
  const persistent =
    storage.isEncryptionAvailable() &&
    (platform !== "linux" ||
      !["basic_text", "unknown"].includes(storage.getSelectedStorageBackend()));
  let temporary;
  function reset() {
    const key = createKey();
    if (!persistent) {
      if (platform === "win32" || fs.existsSync(file))
        throw Error("系统密钥存储不可用，请检查系统登录状态");
      return (temporary = key);
    }
    const tmp = file + "." + randomBytes(6).toString("hex");
    try {
      fs.writeFileSync(tmp, storage.encryptString(key), {
        mode: 0o600,
        flag: "wx",
      });
      fs.renameSync(tmp, file);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
    return key;
  }
  function get() {
    if (!fs.existsSync(file)) return temporary || reset();
    if (!persistent) throw Error("无法访问系统密钥存储");
    try {
      const key = storage.decryptString(fs.readFileSync(file));
      if (/^md_[a-f0-9]{48}$/.test(key)) return key;
    } catch {}
    throw Error("本机密钥无法解密，请使用原系统用户或手动重置密钥");
  }
  return { get, reset, persistent };
}
module.exports = localKey;
