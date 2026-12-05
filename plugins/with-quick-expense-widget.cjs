const fs = require('node:fs/promises');
const path = require('node:path');
const { withAndroidManifest, withDangerousMod, withInfoPlist, withMainActivity, withXcodeProject } = require('expo/config-plugins');

const targetName = 'QuickExpenseWidget';
const projectFiles = path.join(__dirname, 'quick-expense');

function addAndroid(config) {
  const packageName = config.android.package;
  config = withAndroidManifest(config, (mod) => {
    const app = mod.modResults.manifest.application[0];
    app.$['android:label'] = '@string/family_expenses_name';
    const receiver = packageName + '.QuickExpenseWidget';
    const settings = receiver + 'Settings';
    app.receiver ??= [];
    if (!app.receiver.some((entry) => entry.$['android:name'] === receiver)) {
      app.receiver.push({
        $: { 'android:name': receiver, 'android:exported': 'false', 'android:label': '@string/quick_add_expense' },
        'intent-filter': [{ action: [{ $: { 'android:name': 'android.appwidget.action.APPWIDGET_UPDATE' } }] }],
        'meta-data': [{ $: { 'android:name': 'android.appwidget.provider', 'android:resource': '@xml/quick_expense_widget_info' } }],
      });
    }
    if (!app.activity.some((entry) => entry.$['android:name'] === settings)) {
      app.activity.push({
        $: { 'android:name': settings, 'android:exported': 'true', 'android:theme': '@style/AppTheme',
          'android:label': '@string/quick_widget_settings' },
        'intent-filter': [{ action: [{ $: { 'android:name': 'android.appwidget.action.APPWIDGET_CONFIGURE' } }] }],
      });
    }
    return mod;
  });

  config = withMainActivity(config, (mod) => {
    const { contents } = mod.modResults;
    if (contents.includes('super.attachBaseContext(ukrainianContext(base))')) return mod;
    const declaration = /class MainActivity\s*:\s*ReactActivity\(\)\s*\{/;
    if (!declaration.test(contents)) throw new Error('Cannot add Ukrainian calendar locale to MainActivity');
    mod.modResults.contents = contents.replace(declaration, (start) => start + `
  override fun attachBaseContext(base: android.content.Context) {
    super.attachBaseContext(ukrainianContext(base))
  }
`);
    return mod;
  });

  return withDangerousMod(config, ['android', async (mod) => {
    const source = path.join(projectFiles, 'android');
    const main = path.join(mod.modRequest.platformProjectRoot, 'app', 'src', 'main');
    const kotlinDir = path.join(main, 'java', ...packageName.split('.'));
    await fs.mkdir(kotlinDir, { recursive: true });
    const kotlin = await fs.readFile(path.join(source, 'java', 'QuickExpenseWidget.kt'), 'utf8');
    await fs.writeFile(path.join(kotlinDir, 'QuickExpenseWidget.kt'), kotlin.replace(/^package .*/m, 'package ' + packageName));
    await fs.cp(path.join(source, 'res'), path.join(main, 'res'), { recursive: true });
    const provider = path.join(main, 'res', 'xml', 'quick_expense_widget_info.xml');
    const xml = await fs.readFile(provider, 'utf8');
    await fs.writeFile(provider, xml.replace('__WIDGET_SETTINGS__', packageName + '.QuickExpenseWidgetSettings'));
    return mod;
  }]);
}

function addIos(config, bundleIdentifier) {
  config = withInfoPlist(config, (mod) => {
    Object.assign(mod.modResults, {
      CFBundleDevelopmentRegion: 'uk',
      CFBundleLocalizations: ['uk'],
      NSFaceIDUsageDescription: 'Дозвольте застосунку «Сімейні витрати» використовувати Face ID.',
      NSLocalNetworkUsageDescription: 'Дозвольте підключення до локального сервера розробки.',
    });
    return mod;
  });

  config = withDangerousMod(config, ['ios', async (mod) => {
    await fs.cp(path.join(projectFiles, 'ios'), path.join(mod.modRequest.platformProjectRoot, targetName), { recursive: true });
    return mod;
  }]);

  return withXcodeProject(config, (mod) => {
    const project = mod.modResults;
    const firstProject = project.getFirstProject().firstProject;
    firstProject.developmentRegion = 'uk';
    if (!firstProject.knownRegions.includes('uk')) firstProject.knownRegions.push('uk');
    const alreadyAdded = Object.values(project.pbxNativeTargetSection())
      .some((target) => target.isa === 'PBXNativeTarget' && String(target.name).replaceAll('"', '') === targetName);
    if (alreadyAdded) {
      const group = project.pbxGroupByName(targetName);
      if (group) setWidgetGroupPaths(project, group);
      return mod;
    }

    // node-xcode only creates target dependencies if both sections exist already.
    const objects = project.hash.project.objects;
    objects.PBXContainerItemProxy ??= {};
    objects.PBXTargetDependency ??= {};
    const target = project.addTarget(targetName, 'app_extension', targetName, bundleIdentifier);
    const sources = ['QuickExpenseWidget.swift', 'QuickExpenseSelection.intentdefinition'].map((name) => targetName + '/' + name);
    const sourcePhase = project.addBuildPhase(sources, 'PBXSourcesBuildPhase', 'Sources', target.uuid).buildPhase;
    project.addBuildPhase([], 'PBXFrameworksBuildPhase', 'Frameworks', target.uuid);
    project.addBuildPhase([], 'PBXResourcesBuildPhase', 'Resources', target.uuid);

    const group = project.addPbxGroup([], targetName, targetName);
    project.addToPbxGroup(group.uuid, firstProject.mainGroup);
    const references = project.pbxFileReferenceSection();
    for (const [id, file] of Object.entries(references)) {
      const source = sources.find((name) => name === String(file.path).replaceAll('"', ''));
      if (!source) continue;
      if (source.endsWith('.intentdefinition')) {
        file.lastKnownFileType = 'file.intentdefinition';
        const buildFile = sourcePhase.files.find((entry) => project.pbxBuildFileSection()[entry.value].fileRef === id);
        const comment = path.basename(source) + ' in Sources';
        buildFile.comment = comment;
        project.pbxBuildFileSection()[buildFile.value + '_comment'] = comment;
      }
      project.addToPbxGroup({ fileRef: id, basename: path.basename(source) }, group.uuid);
    }
    project.addFile(targetName + '/' + targetName + '-Info.plist', group.uuid);
    setWidgetGroupPaths(project, project.getPBXGroupByKey(group.uuid));

    const products = firstProject.productRefGroup || project.findPBXGroupKey({ name: 'Products' });
    if (products) {
      const children = project.getPBXGroupByKey(products).children;
      const reference = target.pbxNativeTarget.productReference;
      if (!children.some(({ value }) => value === reference)) {
        project.addToPbxGroup({ fileRef: reference, basename: targetName + '.appex' }, products);
      }
    }

    const configurations = project.pbxXCBuildConfigurationSection();
    const list = objects.XCConfigurationList[target.pbxNativeTarget.buildConfigurationList];
    for (const item of list.buildConfigurations) {
      Object.assign(configurations[item.value].buildSettings, {
        APPLICATION_EXTENSION_API_ONLY: 'YES',
        CODE_SIGN_STYLE: 'Automatic',
        IPHONEOS_DEPLOYMENT_TARGET: '16.4',
        SWIFT_VERSION: '5.0',
        INTENTS_CODEGEN_LANGUAGE: 'Swift',
        TARGETED_DEVICE_FAMILY: '"1,2"',
        SDKROOT: 'iphoneos',
        CURRENT_PROJECT_VERSION: config.ios?.buildNumber ?? '1',
        MARKETING_VERSION: config.version ?? '1.0.0',
      });
    }
    return mod;
  });
}

function setWidgetGroupPaths(project, group) {
  // Xcode treats node-xcode's default path of "undefined" as an actual directory.
  group.path = targetName;
  const references = project.pbxFileReferenceSection();
  for (const { value } of group.children) {
    const file = references[value];
    if (file?.path) file.path = path.basename(String(file.path).replaceAll('"', ''));
  }
}

module.exports = function withQuickExpenseWidget(config) {
  const bundleIdentifier = config.ios.bundleIdentifier + '.' + targetName;
  const eas = (config.extra.eas.build ??= {});
  const experimental = (eas.experimental ??= {});
  const ios = (experimental.ios ??= {});
  const extensions = (ios.appExtensions ??= []);
  if (!extensions.some((extension) => extension.targetName === targetName)) {
    extensions.push({ targetName, bundleIdentifier, entitlements: {} });
  }
  return addIos(addAndroid(config), bundleIdentifier);
};
