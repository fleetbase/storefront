import StoreSettingsController from '../../utils/store-settings-controller';

/** The quick replies staff send from an order's chat, for orders and for bookings. */
export default class SettingsMessagesController extends StoreSettingsController {
    get quickRepliesText() {
        return this.repliesText('quick_replies');
    }

    get bookingQuickRepliesText() {
        return this.repliesText('booking_quick_replies');
    }
}
