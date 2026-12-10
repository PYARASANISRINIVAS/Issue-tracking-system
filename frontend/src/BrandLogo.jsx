
import "./BrandLogo.css";

export default function BrandLogo({ size = "normal" }) {
  return (
    <div className={`acx-brand acx-brand-${size}`}>
      {/* <div className="acx-symbol">
        <span>A</span>
      </div> */}

      <div className="acx-wordmark">
        <span className="acx-name">Team</span>
        <span className="agentix-name">Acxelin</span>
      </div>
    </div>
  );
}
