/** テスト用にOPFSのディレクトリ・ファイル・書き込みストリームをメモリ上で再現する。 */
export interface FakeOpfsHooks {
  /** 書き込み直前に割り込むフック。非同期遅延やエラー注入に使う。 */
  onBeforeWrite?: (fileName: string, content: string) => Promise<void> | void
  /** close直前に割り込むフック。容量不足や中断エラーの注入に使う。 */
  onBeforeClose?: (fileName: string, content: string) => Promise<void> | void
  /** 読み戻し時に割り込むフック。読み戻し失敗や改ざんの再現に使う。 */
  onReadFile?: (fileName: string, raw: string) => Promise<string> | string
}

/** テスト用のメモリ内ファイルハンドル。 */
class FakeFileHandle {
  readonly kind = 'file' as const
  readonly name: string
  private readonly files: Map<string, string>
  private readonly hooks: FakeOpfsHooks

  constructor(name: string, files: Map<string, string>, hooks: FakeOpfsHooks) {
    this.name = name
    this.files = files
    this.hooks = hooks
  }

  /** ファイル内容を読み出す。 */
  async getFile(): Promise<File> {
    if (!this.files.has(this.name)) {
      throw new DOMException('File not found', 'NotFoundError')
    }

    const stored = this.files.get(this.name)!
    const content = this.hooks.onReadFile
      ? await this.hooks.onReadFile(this.name, stored)
      : stored

    return {
      name: this.name,
      text: async () => content,
    } as File
  }

  /** 書き込みストリームを作成し、close 時にファイルを確定する。 */
  async createWritable(): Promise<FileSystemWritableFileStream> {
    let buffer = ''
    let aborted = false
    const fileName = this.name
    const files = this.files
    const hooks = this.hooks

    return {
      async write(data: string | Blob | ArrayBuffer | ArrayBufferView) {
        if (aborted) {
          throw new Error('Stream aborted')
        }

        const chunk = typeof data === 'string' ? data : String(data)
        await hooks.onBeforeWrite?.(fileName, chunk)
        buffer += chunk
      },
      async close() {
        if (aborted) {
          throw new Error('Stream aborted')
        }

        await hooks.onBeforeClose?.(fileName, buffer)
        files.set(fileName, buffer)
      },
      async abort() {
        aborted = true
      },
    } as unknown as FileSystemWritableFileStream
  }
}

/** テスト用のメモリ内ディレクトリハンドル。 */
export class FakeDirectoryHandle {
  readonly kind = 'directory' as const
  readonly name: string
  readonly directories = new Map<string, FakeDirectoryHandle>()
  readonly files = new Map<string, string>()
  readonly hooks: FakeOpfsHooks

  constructor(name = 'root', hooks: FakeOpfsHooks = {}) {
    this.name = name
    this.hooks = hooks
  }

  /** 子ディレクトリを取得または作成する。 */
  async getDirectoryHandle(
    name: string,
    options?: FileSystemGetDirectoryOptions,
  ): Promise<FileSystemDirectoryHandle> {
    let child = this.directories.get(name)

    if (!child) {
      if (!options?.create) {
        throw new DOMException(`Directory ${name} not found`, 'NotFoundError')
      }

      child = new FakeDirectoryHandle(name, this.hooks)
      this.directories.set(name, child)
    }

    return child as unknown as FileSystemDirectoryHandle
  }

  /** 配下のファイルハンドルを取得または作成する。 */
  async getFileHandle(
    name: string,
    options?: FileSystemGetFileOptions,
  ): Promise<FileSystemFileHandle> {
    if (!this.files.has(name)) {
      if (!options?.create) {
        throw new DOMException(`File ${name} not found`, 'NotFoundError')
      }

      this.files.set(name, '')
    }

    return new FakeFileHandle(name, this.files, this.hooks) as unknown as FileSystemFileHandle
  }

  /** 配下のファイルまたはディレクトリを削除する。 */
  async removeEntry(name: string): Promise<void> {
    if (this.files.delete(name) || this.directories.delete(name)) {
      return
    }

    throw new DOMException(`Entry ${name} not found`, 'NotFoundError')
  }

  /** 配下のハンドルを非同期イテレータで列挙する。 */
  async *values(): AsyncIterableIterator<FileSystemHandle> {
    for (const dir of this.directories.values()) {
      yield dir as unknown as FileSystemHandle
    }

    for (const fileName of this.files.keys()) {
      yield new FakeFileHandle(fileName, this.files, this.hooks) as unknown as FileSystemHandle
    }
  }

  /** 配下の [名前, ハンドル] を非同期イテレータで列挙する。 */
  async *entries(): AsyncIterableIterator<[string, FileSystemHandle]> {
    for (const [name, dir] of this.directories.entries()) {
      yield [name, dir as unknown as FileSystemHandle]
    }

    for (const fileName of this.files.keys()) {
      yield [fileName, new FakeFileHandle(fileName, this.files, this.hooks) as unknown as FileSystemHandle]
    }
  }
}

/** 複数タブ間で共有する Web Locks のFIFO直列化をテスト用に再現する。 */
export function createFakeLocks() {
  const queues = new Map<string, Promise<unknown>>()
  const history: string[] = []

  const locks: Pick<LockManager, 'request'> = {
    request(name: string, callbackOrOptions: unknown, maybeCallback?: unknown): Promise<unknown> {
      const callback = (
        typeof callbackOrOptions === 'function' ? callbackOrOptions : maybeCallback
      ) as (lock: Lock | null) => Promise<unknown> | unknown

      const previous = queues.get(name) ?? Promise.resolve()
      const run = previous.then(async () => {
        history.push(`enter:${name}`)

        try {
          return await callback({ name, mode: 'exclusive' } as Lock)
        } finally {
          history.push(`leave:${name}`)
        }
      })

      queues.set(name, run.then(() => undefined, () => undefined))

      return run
    },
  } as Pick<LockManager, 'request'>

  return {
    locks,
    history,
  }
}

/** 外部から解決タイミングを制御できる遅延Promiseを作る。 */
export function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })

  return { promise, resolve, reject }
}

/** jsdom の navigator.storage / navigator.locks へテスト用OPFSとロックを差し込む。 */
export function stubNavigatorOpfs(
  root: FakeDirectoryHandle | null,
  locks: Pick<LockManager, 'request'> | null = createFakeLocks().locks,
): () => void {
  const originalStorage = Object.getOwnPropertyDescriptor(navigator, 'storage')
  const originalLocks = Object.getOwnPropertyDescriptor(navigator, 'locks')

  Object.defineProperty(navigator, 'storage', {
    configurable: true,
    value: root
      ? { getDirectory: async () => root as unknown as FileSystemDirectoryHandle }
      : undefined,
  })

  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: locks ?? undefined,
  })

  return () => {
    if (originalStorage) {
      Object.defineProperty(navigator, 'storage', originalStorage)
    } else {
      delete (navigator as unknown as Record<string, unknown>).storage
    }

    if (originalLocks) {
      Object.defineProperty(navigator, 'locks', originalLocks)
    } else {
      delete (navigator as unknown as Record<string, unknown>).locks
    }
  }
}
