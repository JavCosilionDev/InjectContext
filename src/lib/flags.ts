/**
 * Feature flags.
 *
 * FS_DOWNLOAD_FALLBACK_ENABLED
 * ----------------------------
 * When `true`, the wizard offers an alternative save mode that writes files
 * through `chrome.downloads` instead of the File System Access API. It exists
 * for the rare case where `showDirectoryPicker()` cannot be used in the
 * extension page. Normal installations should keep this `false`.
 *
 * The fallback is intentionally limited: files are downloaded under
 * `Downloads/InjectContext/` and the registry is mirrored in
 * `chrome.storage.local`, because extensions cannot read back downloaded files.
 */
export const FS_DOWNLOAD_FALLBACK_ENABLED = false;

/** Download folder used only when the fallback flag above is enabled. */
export const DOWNLOAD_FALLBACK_ROOT = 'InjectContext';
