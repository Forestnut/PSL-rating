import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import type { ReactNode } from "react";

vi.mock("@/components/ui/Overlay", () => ({
  Modal: ({
    open,
    title,
    description,
    children,
    footer,
  }: {
    open: boolean;
    title?: ReactNode;
    description?: ReactNode;
    children: ReactNode;
    footer?: ReactNode;
  }) =>
    open ? (
      <div role="dialog" data-testid="guided-camera-modal">
        {title && <div>{title}</div>}
        {description && <div>{description}</div>}
        <div>{children}</div>
        {footer && <div>{footer}</div>}
      </div>
    ) : null,
}));

import { FileInput } from "../src/components/ui/Controls";
import { GuidedCamera, describeCameraError } from "../src/components/analysis/GuidedCamera";
import { VideoScanImport } from "../src/components/analysis/VideoScanImport";

const namedError = (name: string, message = "failed") => Object.assign(new Error(message), { name });

describe("describeCameraError", () => {
  it("reports HTTPS requirement when not in a secure context", () => {
    expect(describeCameraError(null, false)).toMatch(/HTTPS|secure connection/i);
    expect(describeCameraError(namedError("NotAllowedError"), false)).toMatch(/HTTPS|secure connection/i);
  });

  it("explains permission denial for NotAllowedError and PermissionDeniedError", () => {
    expect(describeCameraError(new DOMException("Denied", "NotAllowedError"), true)).toMatch(/permission/i);
    expect(describeCameraError(namedError("PermissionDeniedError"), true)).toMatch(/permission/i);
  });

  it("explains missing hardware for NotFoundError and DevicesNotFoundError", () => {
    expect(describeCameraError(namedError("NotFoundError"), true)).toMatch(/No camera/i);
    expect(describeCameraError(namedError("DevicesNotFoundError"), true)).toMatch(/No camera/i);
  });

  it("explains camera in use for NotReadableError and TrackStartError", () => {
    expect(describeCameraError(namedError("NotReadableError"), true)).toMatch(/already in use/i);
    expect(describeCameraError(namedError("TrackStartError"), true)).toMatch(/already in use/i);
  });

  it("explains constraint mismatch for OverconstrainedError", () => {
    expect(describeCameraError(namedError("OverconstrainedError"), true)).toMatch(/resolution or lens/i);
    expect(describeCameraError(namedError("ConstraintNotSatisfiedError"), true)).toMatch(/resolution or lens/i);
  });

  it("handles SecurityError, AbortError, and unknown fallback errors", () => {
    expect(describeCameraError(namedError("SecurityError"), true)).toMatch(/security settings/i);
    expect(describeCameraError(namedError("AbortError"), true)).toMatch(/interrupted/i);
    expect(describeCameraError(new Error("unknown"), true)).toMatch(/Could not start the camera/i);
    expect(describeCameraError(null, true)).toMatch(/Could not start the camera/i);
  });
});

describe("FileInput capture attribute", () => {
  it("passes capture attribute when specified and omits it when unset", () => {
    const userHtml = renderToString(<FileInput accept="image/*" capture="user" label="Selfie" onFiles={() => {}} />);
    expect(userHtml).toContain('capture="user"');

    const envHtml = renderToString(
      <FileInput accept="image/*" capture="environment" label="Rear" onFiles={() => {}} />,
    );
    expect(envHtml).toContain('capture="environment"');

    const plainHtml = renderToString(<FileInput accept="image/*" label="Pick" onFiles={() => {}} />);
    expect(plainHtml).not.toContain("capture=");
  });
});

describe("GuidedCamera SSR rendering", () => {
  it("renders nothing when closed", () => {
    const html = renderToString(<GuidedCamera open={false} onCancel={() => {}} onCapture={() => {}} />);
    expect(html).toBe("");
  });

  it("renders waiting controls, Enable camera button, and mobile FileInput fallback in front mode", () => {
    const html = renderToString(<GuidedCamera open initialMode="front" onCancel={() => {}} onCapture={() => {}} />);
    expect(html).toContain('data-testid="guided-camera-modal"');
    expect(html).toContain("Guided camera");
    expect(html).toContain("Front");
    expect(html).toContain("Side profile");
    expect(html).toContain("Auto-capture when ready");
    expect(html).toContain("Rear camera");
    expect(html).toContain("Enable camera");
    expect(html).toContain("Take photo with phone camera");
    expect(html).toContain('accept="image/*"');
    expect(html).toContain('capture="user"');
    expect(html).toContain("Take photo");
    expect(html).toContain("Cancel");
  });

  it("renders side mode without auto-capture toggle", () => {
    const html = renderToString(<GuidedCamera open initialMode="side" onCancel={() => {}} onCapture={() => {}} />);
    expect(html).toContain("Side profile");
    expect(html).not.toContain("Auto-capture when ready");
    expect(html).toContain("Enable camera");
    expect(html).toContain("Take photo with phone camera");
  });

  it("renders inline FaceID-style continuous 3D sweep scanner with live AR mesh and radial ring", () => {
    const html = renderToString(
      <GuidedCamera open inline sweep initialMode="front" onCancel={() => {}} onCapture={() => {}} />,
    );
    expect(html).toContain('data-testid="guided-camera-inline"');
    expect(html).toContain('data-testid="live-ar-mesh"');
    expect(html).toContain('data-testid="faceid-ring"');
    expect(html).toContain('data-testid="sweep-steps"');
    expect(html).toContain("Live face scan");
    expect(html).toContain("Continuous 3D sweep");
    expect(html).toContain("100% local");
    expect(html).not.toContain("Skip angle");
    expect(html).not.toContain("Capture Front");
  });
});

describe("VideoScanImport SSR rendering", () => {
  it("renders nothing when closed and shows local video picker when open", () => {
    expect(renderToString(<VideoScanImport open={false} onClose={() => {}} onComplete={() => {}} />)).toBe("");

    const html = renderToString(<VideoScanImport open onClose={() => {}} onComplete={() => {}} />);
    expect(html).toContain('data-testid="video-scan-import"');
    expect(html).toContain("Scan a short video");
    expect(html).toContain("Select video clip");
    expect(html).toContain(".mp4,.webm,.mov");
    expect(html).toContain("100% local in-browser processing");
  });
});
