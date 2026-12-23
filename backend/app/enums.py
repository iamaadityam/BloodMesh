from enum import StrEnum


class Component(StrEnum):
    RBC = "RBC"
    PLATELETS = "PLATELETS"
    PLASMA = "PLASMA"
    CRYO = "CRYO"


class BloodGroup(StrEnum):
    A_POS = "A+"
    A_NEG = "A-"
    B_POS = "B+"
    B_NEG = "B-"
    AB_POS = "AB+"
    AB_NEG = "AB-"
    O_POS = "O+"
    O_NEG = "O-"


class Urgency(StrEnum):
    ROUTINE = "ROUTINE"
    URGENT = "URGENT"
    CRITICAL = "CRITICAL"


class ScreeningStatus(StrEnum):
    CLEARED = "CLEARED"
    TESTING = "TESTING"
    QUARANTINED = "QUARANTINED"
    REACTIVE = "REACTIVE"


class CompatMode(StrEnum):
    STRICT = "STRICT"
    COMPATIBLE = "COMPATIBLE"


class Strategy(StrEnum):
    INDEPENDENT = "INDEPENDENT"
    NEAREST_FIRST = "NEAREST_FIRST"
    FEFO_ONLY = "FEFO_ONLY"
    MIN_COST_FLOW = "MIN_COST_FLOW"
    BLOODMESH = "BLOODMESH"


class TransferStatus(StrEnum):
    RECOMMENDED = "RECOMMENDED"
    APPROVED = "APPROVED"
    DISPATCHED = "DISPATCHED"
    RECEIVED = "RECEIVED"
    REJECTED = "REJECTED"
    CANCELLED = "CANCELLED"
    EXPIRED = "EXPIRED"


class Settlement(StrEnum):
    FEE = "FEE"
    CREDIT = "CREDIT"


class SolverStatus(StrEnum):
    OPTIMAL = "OPTIMAL"
    FEASIBLE = "FEASIBLE"
    INFEASIBLE = "INFEASIBLE"
    UNKNOWN = "UNKNOWN"
