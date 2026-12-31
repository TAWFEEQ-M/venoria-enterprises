import { db, type BackupFileHandle, type DeviceBackupConnection } from './db';
import { createBackup } from './storage';

export interface DeviceBackupStatus {
  status: 'unsupported' | 'disconnected' | 'checking' | 'ready' | 'pending' | 'writing' | 'permission-needed' | 'conflict' | 'error';
  fileName?: string;
  lastSyncedAt?: string;
  message?: string;
}

interface BackupPickerWindow extends Window {
  showSaveFilePicker?: (options: {
    suggestedName: string;
    excludeAcceptAllOption: boolean;
    types: Array<{ description: string; accept: Record<string, string[]> }>;
  }) => Promise<BackupFileHandle>;
}

const listeners = new Set<(status: DeviceBackupStatus) => void>();
const supported = typeof window !== 'undefined' && typeof (window as BackupPickerWindow).showSaveFilePicker === 'function';
let status: DeviceBackupStatus = { status: supported ? 'disconnected' : 'unsupported' };
let activeConnection: DeviceBackupConnection | undefined;
let syncTimer: number | undefined;
let syncInProgress: Promise<void> | undefined;
let syncRequested = false;
let syncPauseDepth = 0;

function publish(next: DeviceBackupStatus) {
  status = next;
  for (const listener of listeners) listener(next);
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function isPickerCancellation(error: unknown) {
  return error instanceof DOMException && error.name === 'AbortError';
}

async function fileHash(file: File): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function checkPermission(handle: BackupFileHandle) {
  return handle.queryPermission ? handle.queryPermission({ mode: 'readwrite' }) : 'prompt';
}

async function verifyConnection(connection: DeviceBackupConnection) {
  const permission = await checkPermission(connection.fileHandle);
  if (permission !== 'granted') {
    publish({ status: 'permission-needed', fileName: connection.fileHandle.name, lastSyncedAt: connection.lastSyncedAt });
    return false;
  }

  const currentHash = await fileHash(await connection.fileHandle.getFile());
  if (currentHash !== connection.contentHash) {
    publish({
      status: 'conflict',
      fileName: connection.fileHandle.name,
      lastSyncedAt: connection.lastSyncedAt,
      message: 'The backup file changed outside Venoria. Automatic updates are paused to protect its contents.',
    });
    return false;
  }

  publish({ status: 'ready', fileName: connection.fileHandle.name, lastSyncedAt: connection.lastSyncedAt });
  return true;
}

export function subscribeDeviceBackup(listener: (next: DeviceBackupStatus) => void) {
  listeners.add(listener);
  listener(status);
  return () => {
    listeners.delete(listener);
  };
}

export function getDeviceBackupStatus() {
  return status;
}

export async function initializeDeviceBackup() {
  if (!supported) {
    publish({
      status: 'unsupported',
      message: 'This browser cannot keep a file connected for automatic updates. Use Download backup and upload it on the other device.',
    });
    return;
  }

  publish({ status: 'checking' });
  try {
    const connection = await db.backupConnections.get('primary');
    activeConnection = connection;
    if (!connection) {
      publish({ status: 'disconnected' });
      return;
    }
    await verifyConnection(connection);
  } catch (error) {
    publish({ status: 'error', fileName: activeConnection?.fileHandle.name, message: errorMessage(error, 'The connected backup file could not be checked.') });
  }
}

export async function pickDeviceBackupFile(): Promise<BackupFileHandle | null> {
  const picker = (window as BackupPickerWindow).showSaveFilePicker;
  if (!picker) {
    publish({
      status: 'unsupported',
      message: 'This browser cannot keep a file connected for automatic updates. Use Download backup and upload it on the other device.',
    });
    return null;
  }

  try {
    const handle = await picker.call(window, {
      suggestedName: 'venoria-backup.json',
      excludeAcceptAllOption: true,
      types: [{ description: 'Venoria JSON backup', accept: { 'application/json': ['.json'] } }],
    });
    let permission = await checkPermission(handle);
    if (permission !== 'granted' && handle.requestPermission) {
      permission = await handle.requestPermission({ mode: 'readwrite' });
    }
    if (permission !== 'granted') {
      publish({ status: 'permission-needed', fileName: handle.name });
      throw new Error('File permission was not granted. The browser database is unchanged; allow access and try again.');
    }
    return handle;
  } catch (error) {
    if (isPickerCancellation(error)) return null;
    throw error;
  }
}

export async function connectDeviceBackupFile(handle: BackupFileHandle) {
  syncPauseDepth++;
  if (syncTimer !== undefined) window.clearTimeout(syncTimer);
  syncTimer = undefined;
  try {
    if (syncInProgress) await syncInProgress;
    let permission = await checkPermission(handle);
    if (permission !== 'granted' && handle.requestPermission) {
      permission = await handle.requestPermission({ mode: 'readwrite' });
    }
    if (permission !== 'granted') {
      publish({ status: 'permission-needed', fileName: handle.name, message: 'Allow Venoria to update the selected backup file.' });
      throw new Error('File permission was not granted. The browser database is unchanged; allow access and try again.');
    }

    publish({ status: 'writing', fileName: handle.name });
    await writeBackupFile(handle, await createBackup());
    const file = await handle.getFile();
    const connection: DeviceBackupConnection = {
      id: 'primary',
      fileHandle: handle,
      contentHash: await fileHash(file),
      lastSyncedAt: new Date().toISOString(),
    };
    await db.backupConnections.put(connection);
    activeConnection = connection;
    syncRequested = false;
    publish({ status: 'ready', fileName: handle.name, lastSyncedAt: connection.lastSyncedAt });
  } catch (error) {
    if (status.status !== 'permission-needed') {
      publish({ status: 'error', fileName: handle.name, message: errorMessage(error, 'The backup file could not be connected.') });
    }
    throw error;
  } finally {
    syncPauseDepth--;
    if (syncPauseDepth === 0 && syncRequested) scheduleSync();
  }
}

async function writeBackupFile(handle: BackupFileHandle, backup: Record<string, unknown>) {
  const writable = await handle.createWritable();
  try {
    await writable.write(JSON.stringify(backup, null, 2));
    await writable.close();
  } catch (error) {
    await writable.abort?.();
    throw error;
  }
}

export async function requestDeviceBackupPermission() {
  const connection = activeConnection ?? await db.backupConnections.get('primary');
  if (!connection) {
    publish({ status: 'disconnected' });
    return;
  }

  activeConnection = connection;
  try {
    let permission = await checkPermission(connection.fileHandle);
    if (permission !== 'granted' && connection.fileHandle.requestPermission) {
      permission = await connection.fileHandle.requestPermission({ mode: 'readwrite' });
    }
    if (permission !== 'granted') {
      publish({ status: 'permission-needed', fileName: connection.fileHandle.name, lastSyncedAt: connection.lastSyncedAt });
      return;
    }
    if (await verifyConnection(connection)) await flushDeviceBackup();
  } catch (error) {
    publish({ status: 'error', fileName: connection.fileHandle.name, message: errorMessage(error, 'Backup file permission could not be restored.') });
  }
}

export async function disconnectDeviceBackupFile() {
  syncPauseDepth++;
  if (syncTimer !== undefined) window.clearTimeout(syncTimer);
  syncTimer = undefined;
  try {
    if (syncInProgress) await syncInProgress;
    syncRequested = false;
    activeConnection = undefined;
    await db.backupConnections.delete('primary');
    publish({ status: supported ? 'disconnected' : 'unsupported' });
  } finally {
    syncPauseDepth--;
  }
}

export async function runWithDeviceBackupPaused<T>(action: () => Promise<T>): Promise<T> {
  syncPauseDepth++;
  if (syncTimer !== undefined) window.clearTimeout(syncTimer);
  syncTimer = undefined;
  try {
    return await action();
  } finally {
    syncPauseDepth--;
    if (syncPauseDepth === 0 && syncRequested) scheduleSync();
  }
}

export async function flushDeviceBackup(): Promise<DeviceBackupStatus> {
  if (syncTimer !== undefined) window.clearTimeout(syncTimer);
  syncTimer = undefined;
  if (syncPauseDepth > 0) {
    syncRequested = true;
    return status;
  }
  if (syncInProgress) {
    syncRequested = true;
    await syncInProgress;
    if (syncRequested) {
      syncRequested = false;
      return flushDeviceBackup();
    }
    return status;
  }
  if (!activeConnection || status.status === 'conflict' || status.status === 'permission-needed') return status;

  syncRequested = false;
  const work = syncCurrentBackup();
  syncInProgress = work;
  try {
    await work;
  } finally {
    syncInProgress = undefined;
  }
  if (syncRequested) {
    syncRequested = false;
    return flushDeviceBackup();
  }
  return status;
}

async function syncCurrentBackup() {
  const connection = activeConnection;
  if (!connection) return;
  try {
    const permission = await checkPermission(connection.fileHandle);
    if (permission !== 'granted') {
      publish({ status: 'permission-needed', fileName: connection.fileHandle.name, lastSyncedAt: connection.lastSyncedAt });
      return;
    }

    const currentHash = await fileHash(await connection.fileHandle.getFile());
    if (currentHash !== connection.contentHash) {
      publish({
        status: 'conflict',
        fileName: connection.fileHandle.name,
        lastSyncedAt: connection.lastSyncedAt,
        message: 'The backup file changed outside Venoria. Automatic updates are paused to protect its contents.',
      });
      return;
    }

    publish({ status: 'writing', fileName: connection.fileHandle.name, lastSyncedAt: connection.lastSyncedAt });
    await writeBackupFile(connection.fileHandle, await createBackup());
    const updatedFile = await connection.fileHandle.getFile();
    const updatedConnection: DeviceBackupConnection = {
      ...connection,
      contentHash: await fileHash(updatedFile),
      lastSyncedAt: new Date().toISOString(),
    };
    await db.backupConnections.put(updatedConnection);
    activeConnection = updatedConnection;
    publish({ status: 'ready', fileName: connection.fileHandle.name, lastSyncedAt: updatedConnection.lastSyncedAt });
  } catch (error) {
    publish({
      status: 'error',
      fileName: connection.fileHandle.name,
      lastSyncedAt: connection.lastSyncedAt,
      message: errorMessage(error, 'The device backup file could not be updated.'),
    });
  }
}

function scheduleSync() {
  if (!activeConnection || status.status === 'conflict' || status.status === 'permission-needed') return;
  syncRequested = true;
  if (syncPauseDepth > 0) return;
  if (syncTimer !== undefined) window.clearTimeout(syncTimer);
  publish({ status: 'pending', fileName: activeConnection.fileHandle.name, lastSyncedAt: activeConnection.lastSyncedAt });
  syncTimer = window.setTimeout(() => {
    syncTimer = undefined;
    void flushDeviceBackup();
  }, 400);
}

for (const table of [
  db.products, db.customers, db.orders, db.movements, db.purchases,
  db.invoices, db.customFields, db.settings,
]) {
  table.hook('creating', scheduleSync);
  table.hook('updating', scheduleSync);
  table.hook('deleting', scheduleSync);
}
