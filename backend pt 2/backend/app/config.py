"""Illustrative values; verify with a licensed blood bank and NBTC/state guidance."""

from dataclasses import dataclass

from backend.app.enums import Component


@dataclass(frozen=True)
class ComponentConfig:
    shelf_life_hours: int
    max_transit_hours: int
    receiving_buffer_hours: int = 2
    storage_note: str = "Illustrative only; verify locally"
    fee_inr_per_unit: int = 0


COMPONENT_CONFIG = {
    Component.RBC: ComponentConfig(42 * 24, 6, fee_inr_per_unit=120),
    Component.PLATELETS: ComponentConfig(5 * 24, 2, fee_inr_per_unit=80),
    Component.PLASMA: ComponentConfig(365 * 24, 6, storage_note="Frozen; illustrative"),
    Component.CRYO: ComponentConfig(365 * 24, 6, storage_note="Frozen; illustrative"),
}

TRANSPORT_COST_PER_KM_INR = 20  # Illustrative estimate; verify with local operating policy.
FIXED_SHIPMENT_COST_INR = 100  # Illustrative planning cost, not a blood price.
