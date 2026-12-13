import CombatEvent from "./combatEvent";

class CurseExpirationEvent extends CombatEvent {
    static type = "curseExpiration";

    constructor(time, curseAmount, source) {
        super(CurseExpirationEvent.type, time);

        this.curseAmount = curseAmount;

        this.source = source;
    }
}

export default CurseExpirationEvent;