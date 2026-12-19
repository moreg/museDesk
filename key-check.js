const { app, safeStorage } = require("electron");
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const root = fs.mkdtempSync(path.join(app.getPath("temp"), "muse-key-"));
app.setPath("userData", root);
app
  .whenReady()
  .then(() => {
    const file = path.join(root, "test.enc");
    const open = () => require("./local-key")(file, safeStorage);
    const store = open();
    assert.ok(store.persistent);
    const key = store.get();
    assert.ok(open().get() === key);
    assert.ok(!fs.readFileSync(file).includes(key));
    const rotated = store.reset();
    assert.ok(rotated !== key && open().get() === rotated);
    fs.unlinkSync(file);
    console.log("Windows secure key check passed");
    app.exit(0);
  })
  .catch(() => {
    console.error("Windows secure key check failed");
    app.exit(1);
  });
