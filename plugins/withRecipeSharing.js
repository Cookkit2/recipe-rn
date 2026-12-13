const { withMainActivity, withXcodeProject } = require("expo/config-plugins");
const withSharing = require("expo-sharing/app.plugin").default;
const fs = require("fs");
const path = require("path");
const plist = require("@expo/plist").default;

function customizeAndroidActivity(source) {
  const marker = "  // Cookkit: incoming text shares";
  if (source.includes(marker)) return source;
  const create = "    super.onCreate(null)";
  const activity = "class MainActivity : ReactActivity() {";
  if (
    !source.includes(create) ||
    !source.includes(activity) ||
    source.includes("override fun onNewIntent(")
  ) {
    throw new Error("MainActivity changed. Review incoming recipe sharing before rebuilding.");
  }
  const share = fs.readFileSync(path.join(__dirname, "recipe-share-android.kt"), "utf8").trimEnd();
  return source
    .replace(
      activity,
      activity + "\n" + marker + "\n" + share + "\n  // Cookkit: end incoming text shares\n"
    )
    .replace(create, "    normalizeRecipeShare(intent)\n" + create);
}

function ensureShareExtensionDependency(project) {
  const { uuid: applicationId, firstTarget: application } = project.getFirstTarget();
  const extensionId = Object.keys(project.pbxNativeTargetSection()).find(
    (key) =>
      project.pbxNativeTargetSection()[key]?.name?.replaceAll('"', "") === "expo-sharing-extension"
  );
  if (!extensionId) throw new Error("Cookkit share extension target is missing.");
  const objects = project.hash.project.objects;
  objects.PBXTargetDependency ??= {};
  objects.PBXContainerItemProxy ??= {};
  application.dependencies ??= [];
  if (
    !application.dependencies.some(
      ({ value }) => objects.PBXTargetDependency[value]?.target === extensionId
    )
  ) {
    // EAS discovers extension signing targets through explicit PBXTargetDependency entries.
    project.addTargetDependency(applicationId, [extensionId]);
  }
}

function customizeExtension(platformRoot) {
  const directory = path.join(platformRoot, "expo-sharing-extension");
  const infoPath = path.join(directory, "Info.plist");
  const info = plist.parse(fs.readFileSync(infoPath, "utf8"));
  info.CFBundleDisplayName = "Cookkit Import";
  fs.writeFileSync(infoPath, plist.build(info));

  const controllerPath = path.join(directory, "ShareIntoViewController.swift");
  let source = fs.readFileSync(controllerPath, "utf8");
  if (!source.includes("Cookkit: preserve shared captions")) {
    const items = "    for item in items {\n";
    const payload = "          results.append(payload)\n";
    if (!source.includes(items) || !source.includes(payload))
      throw new Error(
        "Expo Sharing's extension template changed; review caption handling before rebuilding."
      );
    source = source.replace(
      items,
      `${items}      // Cookkit: preserve shared captions alongside URL attachments.
      if let caption = item.attributedContentText?.string,
         !caption.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        results.append(SharePayload(type: .text, value: caption, mimeType: "text/plain", metadata: nil))
      }
`
    );
    source = source.replace(
      payload,
      `${payload}          if payload.type == .url,
             provider.hasItemConformingToTypeIdentifier(UTType.text.identifier),
             let caption = await handleText(provider), caption.value != payload.value {
            results.append(caption)
          }
`
    );
    fs.writeFileSync(controllerPath, source);
  }
}

module.exports = function withRecipeSharing(config, options) {
  if (options?.android?.enabled) {
    config = withMainActivity(config, (config) => {
      config.modResults.contents = customizeAndroidActivity(config.modResults.contents);
      return config;
    });
  }
  // Apply Cookkit's iPhone-only build settings after the extension is generated.
  config = withXcodeProject(config, (config) => {
    customizeExtension(config.modRequest.platformProjectRoot);
    ensureShareExtensionDependency(config.modResults);
    const configurations = config.modResults.pbxXCBuildConfigurationSection();
    for (const entry of Object.values(configurations)) {
      const settings = entry.buildSettings;
      if (!settings || !String(settings.INFOPLIST_FILE).includes("expo-sharing-extension/"))
        continue;
      settings.TARGETED_DEVICE_FAMILY = "1";
      settings.ENABLE_USER_SCRIPT_SANDBOXING = "NO";
      settings.INFOPLIST_KEY_CFBundleDisplayName = '"Cookkit Import"';
    }
    return config;
  });
  return withSharing(config, options);
};

module.exports.customizeExtension = customizeExtension;
module.exports.customizeAndroidActivity = customizeAndroidActivity;
module.exports.ensureShareExtensionDependency = ensureShareExtensionDependency;
