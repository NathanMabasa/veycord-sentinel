import { Link } from "react-router-dom";
import { appConfig } from "../config";
import "./Brand.css";

type BrandPlacement = "site" | "preview" | "console" | "footer";

export default function Brand({ placement = "site" }: { placement?: BrandPlacement }) {
  const className = `brand brand--${placement}`;
  // The private app and the public website have separate hostnames. On the
  // private app, the site and footer lockups should take users back to the
  // public Veycord website instead of reloading the app sign-in page.
  if (!appConfig.publicDemo && (placement === "site" || placement === "footer")) {
    return (
      <a
        href="https://veycordsentinel.com"
        className={className}
        aria-label="Veycord main website"
      >
        <img className="brand-logo" src="/brand/veycord-wordmark-v2.webp" width={620} height={150} alt="" aria-hidden="true" />
        <img className="brand-mark" src="/brand/veycord-panther.svg" alt="" aria-hidden="true" />
      </a>
    );
  }
  return (
    <Link
      to={placement === "console" ? "/demo" : "/"}
      className={className}
      aria-label="Veycord Sentinel home"
    >
      <img className="brand-logo" src="/brand/veycord-wordmark-v2.webp" width={620} height={150} alt="" aria-hidden="true" />
      <img className="brand-mark" src="/brand/veycord-panther.svg" alt="" aria-hidden="true" />
    </Link>
  );
}
