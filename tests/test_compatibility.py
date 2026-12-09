from backend.app.compatibility import GROUPS, RBC_DONORS, group_compatible
from backend.app.enums import CompatMode, Component


def test_every_donor_recipient_pair_for_rbc():
    for donor in GROUPS:
        for recipient in GROUPS:
            assert group_compatible(Component.RBC, donor, recipient, CompatMode.STRICT) == (
                donor == recipient
            )
            assert group_compatible(Component.RBC, donor, recipient, CompatMode.COMPATIBLE) == (
                donor in RBC_DONORS[recipient]
            )


def test_platelets_are_exact_in_both_modes():
    for donor in GROUPS:
        for recipient in GROUPS:
            for mode in CompatMode:
                assert group_compatible(Component.PLATELETS, donor, recipient, mode) == (
                    donor == recipient
                )
