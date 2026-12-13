import CombatEvent from "./combatEvent";

class WeakenExpirationEvent extends CombatEvent {
    static type = "weakenExpiration";

    constructor(time, weakenAmount, source) {
        super(WeakenExpirationEvent.type, time);
        this.weakenAmount = weakenAmount;
        this.source = source;
    }
}

export default WeakenExpirationEvent;