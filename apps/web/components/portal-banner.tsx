import type { ReactNode } from "react";

import { Icon, type IconName } from "./icons";

export function PortalBanner({
  icon,
  eyebrow,
  title,
  lede,
  stats,
  actions,
}: {
  icon: IconName;
  eyebrow: string;
  title: string;
  lede: string;
  stats?: Array<{ value: ReactNode; label: string }>;
  actions?: ReactNode;
}) {
  return (
    <section className="portal-banner" aria-label={title}>
      <div className="portal-banner-main">
        <div className="portal-banner-top">
          <span className="portal-banner-icon" aria-hidden="true">
            <Icon name={icon} size={24} />
          </span>
          <div>
            <p className="portal-banner-eyebrow">{eyebrow}</p>
            <h2 className="portal-banner-title">{title}</h2>
          </div>
        </div>
        <p className="portal-banner-lede">{lede}</p>
        {actions && <div className="portal-banner-actions">{actions}</div>}
      </div>

      {stats && stats.length > 0 && (
        <div className="portal-banner-stats">
          {stats.map((item) => (
            <div className="portal-banner-stat" key={item.label}>
              <strong>{item.value}</strong>
              <span>{item.label}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
