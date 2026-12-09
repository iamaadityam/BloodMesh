from typing import Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StrictBool

Component = Literal["RBC", "PLATELETS", "PLASMA", "CRYO"]
Group = Literal["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"]
Screen = Literal["CLEARED", "QUARANTINED", "TESTING", "REACTIVE"]
Mode = Literal["STRICT", "COMPATIBLE"]
Urgency = Literal["CRITICAL", "URGENT", "ROUTINE"]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Reset(Input):
    seed: int = 42


class Item(Input):
    institution_id: int = Field(gt=0)
    component: Component
    blood_group: Group
    quantity: int = Field(gt=0, le=100000)


class Inventory(Item):
    collected_at: AwareDatetime
    expires_at: AwareDatetime | None = None
    screening_status: Screen = "TESTING"
    phenotype_tags: list[str] = []


class Patch(Input):
    quantity_available: int | None = Field(default=None, ge=0)
    screening_status: Screen | None = None


class Demand(Item):
    urgency: Urgency
    required_by: AwareDatetime
    required_phenotype_tags: list[str] = []
    is_sos: StrictBool = False


class Run(Input):
    strategy: Literal["BLOODMESH", "NEAREST_FIRST", "FEFO_ONLY", "INDEPENDENT"] = (
        "BLOODMESH"
    )
    compat_mode: Mode = "STRICT"
    time_budget_s: float = Field(default=3, gt=0, le=60)
    use_forecast: bool = False


class Disruption(Input):
    type: Literal["BANK_DOWN", "TRAFFIC", "ROUTE_BLOCKED"]
    institution_id: int | None = None
    from_id: int | None = None
    to_id: int | None = None
    traffic_multiplier: float | None = Field(default=None, gt=0, le=100)


class Approve(Input):
    settlement: Literal["FEE", "CREDIT"]


class Reason(Input):
    reason: str = ""


class Checks(Input):
    documents_ok: StrictBool


class Shipping(Checks):
    cold_chain_ok: StrictBool
    packaging_ok: StrictBool


class Receiving(Checks):
    visual_inspection_ok: StrictBool
    temp_ok: StrictBool


class Dispatch(Input):
    checklist: Shipping


class Receive(Input):
    checklist: Receiving


class Benchmark(Input):
    scenario: Literal[
        "NORMAL",
        "MULTI_EMERGENCY",
        "MASS_EXPIRY",
        "BANK_SHUTDOWN",
        "TRAFFIC_CONGESTION",
        "ALL",
    ]
    seeds: int = Field(default=10, ge=1, le=50)
    compat_mode: Mode = "STRICT"
    horizon_hours: int = Field(default=72, ge=1, le=720)
