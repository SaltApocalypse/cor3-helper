/**
 * Injected by build.js. `undefined` when running an unbundled test/dev build.
 */
declare const __COR3_BUILD_NUMBER__: string | undefined;

/**
 * File System Access picker entry point. Present in Chromium's DOM at runtime
 * but missing from the DOM lib shipped with this TypeScript version.
 */
interface Window {
    showDirectoryPicker?: (options?: {
        id?: string;
        mode?: 'read' | 'readwrite';
        startIn?: string;
    }) => Promise<FileSystemDirectoryHandle>;
}
