"""Compatibility is decision support; qualified staff make clinical decisions."""

from backend.app.enums import BloodGroup, CompatMode, Component

GROUPS = tuple(BloodGroup)
RBC_DONORS = {
    BloodGroup.O_NEG: frozenset({BloodGroup.O_NEG}),
    BloodGroup.O_POS: frozenset({BloodGroup.O_NEG, BloodGroup.O_POS}),
    BloodGroup.A_NEG: frozenset({BloodGroup.O_NEG, BloodGroup.A_NEG}),
    BloodGroup.A_POS: frozenset(
        {BloodGroup.O_NEG, BloodGroup.O_POS, BloodGroup.A_NEG, BloodGroup.A_POS}
    ),
    BloodGroup.B_NEG: frozenset({BloodGroup.O_NEG, BloodGroup.B_NEG}),
    BloodGroup.B_POS: frozenset(
        {BloodGroup.O_NEG, BloodGroup.O_POS, BloodGroup.B_NEG, BloodGroup.B_POS}
    ),
    BloodGroup.AB_NEG: frozenset(
        {BloodGroup.O_NEG, BloodGroup.A_NEG, BloodGroup.B_NEG, BloodGroup.AB_NEG}
    ),
    BloodGroup.AB_POS: frozenset(GROUPS),
}


def group_compatible(
    component: Component, donor: BloodGroup, recipient: BloodGroup, mode: CompatMode
) -> bool:
    if component == Component.PLATELETS or mode == CompatMode.STRICT or component != Component.RBC:
        return donor == recipient
    return donor in RBC_DONORS[recipient]


def substitution_penalty(donor: BloodGroup, recipient: BloodGroup) -> int:
    if donor == recipient:
        return 0
    return 100 + (80 if donor == BloodGroup.O_NEG else 40 if donor == BloodGroup.O_POS else 0)
