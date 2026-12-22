/**
 * In-memory FileSystemDirectoryHandle for tests. It implements the subset of
 * the File System Access API used by src/background/fs.ts and registry.ts.
 */

class MemoryWritable {
  private buffer = '';

  constructor(
    private readonly onClose: (content: string) => void,
    private readonly onAbort: () => void,
  ) {}

  async write(data: string | BufferSource | Blob): Promise<void> {
    if (typeof data === 'string') {
      this.buffer += data;
      return;
    }
    if (data instanceof Blob) {
      this.buffer += await data.text();
      return;
    }
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    this.buffer += new TextDecoder().decode(bytes);
  }

  async close(): Promise<void> {
    this.onClose(this.buffer);
  }

  async abort(): Promise<void> {
    this.onAbort();
  }
}

function notFound(name: string): DOMException {
  return new DOMException(`Entry "${name}" not found`, 'NotFoundError');
}

export class MemoryDirectoryHandle {
  readonly kind = 'directory' as const;
  readonly dirs = new Map<string, MemoryDirectoryHandle>();
  readonly files = new Map<string, string>();
  /** Ordered log of file-system operations, useful to assert temp-write flows. */
  readonly operations: string[] = [];

  constructor(
    readonly name: string,
    private readonly log?: string[],
  ) {}

  private record(operation: string): void {
    this.operations.push(operation);
    this.log?.push(operation);
  }

  async getDirectoryHandle(
    name: string,
    options: { create?: boolean } = {},
  ): Promise<MemoryDirectoryHandle> {
    const existing = this.dirs.get(name);
    if (existing) return existing;
    if (!options.create) throw notFound(name);
    const child = new MemoryDirectoryHandle(name, this.operations);
    this.dirs.set(name, child);
    this.record(`mkdir:${this.name}/${name}`);
    return child;
  }

  async getFileHandle(
    name: string,
    options: { create?: boolean } = {},
  ): Promise<MemoryFileHandle> {
    if (!this.files.has(name) && !options.create) throw notFound(name);
    if (!this.files.has(name)) {
      this.files.set(name, '');
      this.record(`create:${this.name}/${name}`);
    }
    return new MemoryFileHandle(this, name);
  }

  async removeEntry(name: string): Promise<void> {
    if (this.files.delete(name)) {
      this.record(`remove:${this.name}/${name}`);
      return;
    }
    if (this.dirs.delete(name)) {
      this.record(`rmdir:${this.name}/${name}`);
      return;
    }
    throw notFound(name);
  }

  /** Test helpers (not part of the browser API). */
  readJson(path: string[]): unknown {
    const text = this.readText(path);
    return JSON.parse(text);
  }

  readText(path: string[]): string {
    if (path.length === 0) throw new Error('Path is empty');
    let current: MemoryDirectoryHandle = this;
    for (const segment of path.slice(0, -1)) {
      const next = current.dirs.get(segment);
      if (!next) throw new Error(`Missing directory ${segment}`);
      current = next;
    }
    const leaf = path[path.length - 1] as string;
    const content = current.files.get(leaf);
    if (content === undefined) throw new Error(`Missing file ${path.join('/')}`);
    return content;
  }

  hasFile(path: string[]): boolean {
    try {
      this.readText(path);
      return true;
    } catch {
      return false;
    }
  }

  /** Seeds a file without going through the write API. */
  seedFile(name: string, content: string): void {
    this.files.set(name, content);
  }

  seedDir(name: string): MemoryDirectoryHandle {
    const child = new MemoryDirectoryHandle(name, this.operations);
    this.dirs.set(name, child);
    return child;
  }

  asHandle(): FileSystemDirectoryHandle {
    return this as unknown as FileSystemDirectoryHandle;
  }
}

export class MemoryFileHandle {
  readonly kind = 'file' as const;

  constructor(
    private readonly parent: MemoryDirectoryHandle,
    readonly name: string,
  ) {}

  async getFile(): Promise<File> {
    const content = this.parent.files.get(this.name) ?? '';
    return new File([content], this.name, { type: 'text/plain' });
  }

  async createWritable(): Promise<MemoryWritable> {
    return new MemoryWritable(
      (content) => {
        this.parent.files.set(this.name, content);
        this.parent.operations.push(`write:${this.parent.name}/${this.name}`);
      },
      () => {
        // Aborted writes leave the previous content untouched.
      },
    );
  }
}
