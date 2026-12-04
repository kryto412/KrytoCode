import { useEffect, useRef, useState, useSyncExternalStore, type ChangeEvent } from 'react';
import { formatAuthError, savePhoto, SIGNED_OUT, type AuthState } from '../lib/auth';

// The photo goes into every access token, and an oversized token would break all account requests.
const MAX_CHARS = 4000;
const ATTEMPTS = [[64, 0.8], [64, 0.6], [64, 0.4], [48, 0.4]] as const;

/** Centre-crops to a small square, lowering quality until it is small enough to store on the account. */
async function shrink(file: File): Promise<string> {
  const image = await createImageBitmap(file).catch(() => {
    throw new Error('That file is not a readable image. Pick another.');
  });
  const side = Math.min(image.width, image.height);
  const canvas = document.createElement('canvas');
  try {
    for (const [size, quality] of ATTEMPTS) {
      canvas.width = canvas.height = size;
      const draw = canvas.getContext('2d')!;
      draw.fillStyle = '#fff'; // JPEG has no transparency
      draw.fillRect(0, 0, size, size);
      draw.imageSmoothingQuality = 'high';
      draw.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, size, size);
      const photo = canvas.toDataURL('image/jpeg', quality);
      if (photo.length <= MAX_CHARS) return photo;
    }
    throw new Error('That picture is too detailed to save. Pick another.');
  } finally {
    image.close();
  }
}

let upload = { busy: false, error: '' };
const watchers = new Set<() => void>();
const setUpload = (next: Partial<typeof upload>) => {
  upload = { ...upload, ...next };
  watchers.forEach((notify) => notify());
};
const watch = (notify: () => void) => {
  watchers.add(notify);
  return () => void watchers.delete(notify);
};
const snapshot = () => upload;

// One account's upload and its error must never show up under the next one.
let account = 0;
window.addEventListener(SIGNED_OUT, () => {
  account++;
  setUpload({ busy: false, error: '' });
});

async function run(job: () => Promise<void>) {
  if (upload.busy) return;
  const mine = account;
  setUpload({ busy: true, error: '' });
  const error = await job().then(() => '', formatAuthError);
  if (mine === account) setUpload({ busy: false, error });
}

/** File picker plus save/remove; render `input` somewhere that stays mounted while the picker is open. */
export function usePhotoUpload() {
  const file = useRef<HTMLInputElement>(null);
  const { busy, error } = useSyncExternalStore(watch, snapshot);

  const chosen = (e: ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    e.target.value = '';
    if (picked) void run(async () => savePhoto(await shrink(picked)));
  };

  return {
    input: <input ref={file} type="file" accept="image/*" hidden onChange={chosen} />,
    pick: () => void (upload.busy || file.current?.click()),
    remove: () => void run(() => savePhoto(null)),
    busy,
    error,
    reset: () => setUpload({ error: '' }),
  };
}

/** Uploaded photo, else the GitHub or Google picture, else the first letter of the name. */
export default function Avatar({ auth, className = 'size-8 text-sm' }: { auth: AuthState; className?: string }) {
  const [broken, setBroken] = useState<string[]>([]);
  // A picture that failed while offline gets another try once the connection is back.
  useEffect(() => {
    const retry = () => setBroken([]);
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, []);
  const src = [auth.photo, auth.avatarUrl].find((url) => url && !broken.includes(url));
  const initial = ([...(auth.displayName ?? 'Local Guest').trim()][0] ?? '?').toUpperCase();

  return (
    <span aria-hidden="true" className={`grid shrink-0 place-items-center overflow-hidden rounded-full bg-[#f5ae1b] font-medium text-[#3d2800] ${className}`}>
      {src ? <img src={src} alt="" className="size-full object-cover" onError={() => setBroken((all) => [...all, src])} /> : initial}
    </span>
  );
}
