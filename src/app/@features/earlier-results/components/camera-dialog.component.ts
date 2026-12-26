import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { MatDialogConfig, MatDialogRef } from '@angular/material/dialog';

/** Big enough to read a grade report off the frame. */
export const CAMERA_DIALOG: MatDialogConfig = {
  width: 'min(960px, 96vw)',
  maxWidth: '96vw',
  disableClose: true,
};

type CameraState = 'starting' | 'live' | 'taken' | 'refused';

/**
 * A hand-kept copy of the management portal's `camera-dialog` (old
 * results), for earlier results (2026-12-26): change one, change both.
 *
 * Taking a photo of a grade report with this computer's camera (2026-12-23).
 * A phone uses its own camera app instead (`capture` on the file input),
 * which takes a sharper photo than a video frame. The highest resolution
 * the camera offers is asked for: the reader needs to see each digit.
 * Closes with the photo as a JPEG `File`, or null.
 */
@Component({
  selector: 'app-camera-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="er-dialog">
      <h2>Take a photo of the grade report</h2>
      <p>
        Hold the paper flat and fill the frame with the whole table and its
        heading row. Good light helps.
      </p>

      <div class="frame">
        <video
          #video
          [hidden]="state() !== 'live' && state() !== 'starting'"
          autoplay
          playsinline
          muted
        ></video>
        @if (shot(); as url) {
          <img [src]="url" alt="The photo just taken" />
        }
        @if (state() === 'starting') {
          <p class="note">Starting the camera…</p>
        }
        @if (state() === 'refused') {
          <p class="note">{{ refusal() }}</p>
        }
      </div>

      <div class="er-dialog__actions">
        <button
          type="button"
          class="er-btn er-btn--outline"
          (click)="close(null)"
        >
          Cancel
        </button>
        @if (state() === 'taken') {
          <button
            type="button"
            class="er-btn er-btn--outline"
            (click)="retake()"
          >
            Retake
          </button>
          <button
            type="button"
            class="er-btn"
            data-testid="camera-use"
            (click)="use()"
          >
            Use this photo
          </button>
        } @else {
          <button
            type="button"
            class="er-btn"
            data-testid="camera-capture"
            [disabled]="state() !== 'live'"
            (click)="capture()"
          >
            Capture
          </button>
        }
      </div>
    </div>
  `,
  styles: `
    .frame {
      position: relative;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 240px;
      max-height: 65vh;
      overflow: hidden;
      border-radius: 10px;
      background: #111827;
    }
    video,
    img {
      display: block;
      max-width: 100%;
      max-height: 65vh;
    }
    .note {
      position: absolute;
      padding: 16px;
      color: #fff !important;
      text-align: center;
    }
  `,
})
export class CameraDialog {
  private readonly ref =
    inject<MatDialogRef<CameraDialog, File | null>>(MatDialogRef);
  private readonly video =
    viewChild.required<ElementRef<HTMLVideoElement>>('video');

  readonly state = signal<CameraState>('starting');
  readonly refusal = signal('');
  /** The photo just taken, shown for a yes or a retake. */
  readonly shot = signal<string | null>(null);
  private photo: Blob | null = null;
  private stream: MediaStream | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.stop();
      this.forgetShot();
    });
    void this.start();
  }

  private async start(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      this.refuse(
        'This browser cannot use a camera here. Choose a photo instead.'
      );
      return;
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 3840 },
          height: { ideal: 2160 },
        },
      });
      const video = this.video().nativeElement;
      video.srcObject = this.stream;
      await video.play().catch(() => undefined);
      this.state.set('live');
    } catch (error) {
      const name = (error as DOMException)?.name;
      this.refuse(
        name === 'NotAllowedError' || name === 'SecurityError'
          ? 'The camera was not allowed. Allow it in the browser’s address bar, or choose a photo instead.'
          : name === 'NotFoundError' || name === 'OverconstrainedError'
            ? 'No camera was found on this computer. Choose a photo instead.'
            : 'The camera could not be started. Choose a photo instead.'
      );
    }
  }

  capture(): void {
    const video = this.video().nativeElement;
    if (!video.videoWidth || !video.videoHeight) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d')?.drawImage(video, 0, 0);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        this.photo = blob;
        this.forgetShot();
        this.shot.set(URL.createObjectURL(blob));
        this.state.set('taken');
        // The camera light goes off while the photo is looked at.
        this.stop();
      },
      'image/jpeg',
      0.92
    );
  }

  retake(): void {
    this.photo = null;
    this.forgetShot();
    this.state.set('starting');
    void this.start();
  }

  use(): void {
    if (!this.photo) return;
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    this.close(
      new File([this.photo], `grade-report-${stamp}.jpg`, {
        type: 'image/jpeg',
      })
    );
  }

  close(photo: File | null): void {
    this.stop();
    this.ref.close(photo);
  }

  private refuse(message: string): void {
    this.refusal.set(message);
    this.state.set('refused');
  }

  private stop(): void {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
  }

  private forgetShot(): void {
    const url = this.shot();
    if (url) URL.revokeObjectURL(url);
    this.shot.set(null);
  }
}

/** The reader's limit, and a long edge that still shows every digit. */
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const MAX_EDGE = 4000;

/**
 * A photo the reader will take: as it is when it is under 8 MB, else
 * redrawn as a JPEG no longer than 4,000 px on its long edge. A new phone's
 * camera can make photos of 10 MB and more. Returns the photo unchanged when
 * the browser cannot open it (the size check then explains).
 */
export async function fitPhoto(photo: File): Promise<File> {
  if (photo.size <= MAX_PHOTO_BYTES || !photo.type.startsWith('image/'))
    return photo;
  try {
    const bitmap = await createImageBitmap(photo);
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas
      .getContext('2d')
      ?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.9)
    );
    if (!blob) return photo;
    const name = photo.name.replace(/\.[^.]+$/, '') + '.jpg';
    return new File([blob], name, { type: 'image/jpeg' });
  } catch {
    return photo;
  }
}
