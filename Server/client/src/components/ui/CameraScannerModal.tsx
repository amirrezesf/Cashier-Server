import { useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser';
import { Button, Modal } from 'glisse';
import { GlassSelect } from './GlassSelect.tsx';
import { Camera, Flashlight, FlashlightOff, QrCode } from 'lucide-react';
import { toast } from 'sonner';
import { isAndroidDevice } from '../../lib/device.ts';

interface CameraScannerModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDetected: (barcode: string) => void;
}

export function CameraScannerModal({
  open,
  onOpenChange,
  onDetected,
}: CameraScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;

  const isAndroid = isAndroidDevice();
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [userDeviceId, setUserDeviceId] = useState<string>('');
  const [activeDeviceId, setActiveDeviceId] = useState<string>('');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [starting, setStarting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      controlsRef.current?.stop();
      controlsRef.current = null;
      setTorchOn(false);
      setTorchSupported(false);
      setStarting(false);
      setErrorMsg(null);
      return;
    }

    let cancelled = false;
    const reader = new BrowserMultiFormatReader();

    async function init() {
      setErrorMsg(null);
      setStarting(true);

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setStarting(false);
        setErrorMsg(
          typeof window !== 'undefined' && !window.isSecureContext
            ? 'برای استفاده از دوربین گوشی، برنامه باید با نشانی امن (HTTPS) باز شود.'
            : 'این مرورگر از دسترسی به دوربین پشتیبانی نمی‌کند.'
        );
        return;
      }

      if (!videoRef.current) {
        setStarting(false);
        return;
      }

      const handleDecode = (
        result: { getText: () => string } | undefined,
        _err: unknown,
        c: IScannerControls
      ) => {
        if (cancelled) {
          c.stop();
          return;
        }
        if (result) {
          const text = result.getText().trim();
          if (text) {
            c.stop();
            try {
              if (isAndroid && typeof navigator.vibrate === 'function') {
                navigator.vibrate(60);
              }
            } catch {
              // Ignore vibration errors
            }
            onDetectedRef.current(text);
          }
        }
      };

      try {
        // When no specific camera was chosen yet, request the rear camera via facingMode.
        // Android Chrome leaves device labels empty before permission is granted.
        const controls = userDeviceId
          ? await reader.decodeFromVideoDevice(userDeviceId, videoRef.current, handleDecode)
          : await reader.decodeFromConstraints(
              {
                audio: false,
                video: { facingMode: { ideal: 'environment' } },
              },
              videoRef.current,
              handleDecode
            );

        if (cancelled) {
          controls.stop();
          return;
        }
        controlsRef.current = controls;
        setStarting(false);

        const stream = videoRef.current.srcObject as MediaStream | null;
        const track = stream?.getVideoTracks()?.[0];
        if (track && typeof track.getCapabilities === 'function') {
          const caps = track.getCapabilities() as MediaTrackCapabilities & { torch?: boolean };
          setTorchSupported(Boolean(caps.torch));
        } else {
          setTorchSupported(false);
        }

        // Now that camera permission is granted, enumerate devices with real labels
        const list = await BrowserMultiFormatReader.listVideoInputDevices();
        if (!cancelled) {
          setDevices(list);
          const currentId = track?.getSettings?.().deviceId;
          if (currentId && list.some((d) => d.deviceId === currentId)) {
            setActiveDeviceId(currentId);
          } else if (userDeviceId) {
            setActiveDeviceId(userDeviceId);
          } else if (list[0]) {
            setActiveDeviceId(list[0].deviceId);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setStarting(false);
          const name = err instanceof Error ? err.name : '';
          const msg = err instanceof Error ? err.message : '';
          if (name === 'NotAllowedError' || msg.includes('Permission')) {
            setErrorMsg(
              'دسترسی به دوربین مجاز نیست. لطفاً مجوز دوربین را در تنظیمات مرورگر فعال کنید.'
            );
          } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
            setErrorMsg('هیچ دوربینی روی این دستگاه یافت نشد. می‌توانید از بارکدخوان USB استفاده کنید.');
          } else if (typeof window !== 'undefined' && !window.isSecureContext) {
            setErrorMsg('برای استفاده از دوربین گوشی، برنامه باید با نشانی امن (HTTPS) باز شود.');
          } else {
            setErrorMsg(
              'راه‌اندازی دوربین ممکن نشد. می‌توانید از بارکدخوان USB یا جستجوی دستی استفاده کنید.'
            );
          }
        }
      }
    }

    void init();

    return () => {
      cancelled = true;
      controlsRef.current?.stop();
      controlsRef.current = null;
    };
  }, [open, userDeviceId, isAndroid]);

  const toggleTorch = async () => {
    const stream = videoRef.current?.srcObject as MediaStream | null;
    const track = stream?.getVideoTracks()?.[0];
    if (!track) return;
    try {
      const next = !torchOn;
      await track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] });
      setTorchOn(next);
    } catch {
      toast.warning('تغییر وضعیت چراغ قوه روی این دوربین پشتیبانی نمی‌شود.');
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={isAndroid ? 'اسکن QR با دوربین گوشی' : 'اسکن QR و بارکد با دوربین'}
      footer={
        <Button variant="glass" onClick={() => onOpenChange(false)}>
          بستن
        </Button>
      }
    >
      <div className="space-y-4 w-full max-w-md">
        {devices.length > 1 && (
          <div className="space-y-1.5">
            <div className="text-xs font-medium text-[var(--lg-muted)]">انتخاب دوربین</div>
            <GlassSelect
              value={activeDeviceId}
              onValueChange={(nextId) => {
                setActiveDeviceId(nextId);
                setUserDeviceId(nextId);
              }}
              items={devices.map((d, idx) => ({
                value: d.deviceId,
                label: d.label || `دوربین ${idx + 1}`,
              }))}
            />
          </div>
        )}

        <div className="relative aspect-square sm:aspect-[4/3] max-h-[340px] w-full overflow-hidden rounded-2xl border border-[var(--app-border)] bg-black">
          {errorMsg ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-white/90">
              <Camera className="h-9 w-9 opacity-60" />
              <p className="text-xs leading-6">{errorMsg}</p>
            </div>
          ) : (
            <>
              <video ref={videoRef} className="h-full w-full object-cover" muted playsInline autoPlay />
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="relative h-52 w-52 sm:h-48 sm:w-56 rounded-2xl border-2 border-white/75 shadow-[0_0_0_9999px_rgba(0,0,0,0.42)]">
                  <span className="absolute -top-0.5 -right-0.5 h-6 w-6 rounded-tr-2xl border-t-4 border-r-4 border-white" />
                  <span className="absolute -top-0.5 -left-0.5 h-6 w-6 rounded-tl-2xl border-t-4 border-l-4 border-white" />
                  <span className="absolute -bottom-0.5 -right-0.5 h-6 w-6 rounded-br-2xl border-b-4 border-r-4 border-white" />
                  <span className="absolute -bottom-0.5 -left-0.5 h-6 w-6 rounded-bl-2xl border-b-4 border-l-4 border-white" />
                </div>
              </div>
              {starting && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/45 text-white">
                  <div className="flex items-center gap-2 rounded-full bg-black/60 px-3 py-1.5 text-xs">
                    <QrCode className="h-4 w-4 animate-pulse" />
                    <span>در حال فعال‌سازی دوربین...</span>
                  </div>
                </div>
              )}
              {torchSupported && (
                <div className="absolute bottom-3 left-3">
                  <Button
                    variant="glass"
                    size="sm"
                    onClick={toggleTorch}
                    aria-label={torchOn ? 'خاموش کردن چراغ' : 'روشن کردن چراغ'}
                    icon={torchOn ? <FlashlightOff className="h-4 w-4" /> : <Flashlight className="h-4 w-4" />}
                  >
                    {torchOn ? 'خاموش' : 'چراغ'}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>

        <p className="text-center text-xs text-[var(--lg-muted)]">
          {isAndroid
            ? 'کد QR یا بارکد کالا را مقابل کادر دوربین گوشی نگه دارید.'
            : 'کد QR یا بارکد روی جعبه و برچسب کالا را مقابل کادر قرار دهید.'}
        </p>
      </div>
    </Modal>
  );
}
