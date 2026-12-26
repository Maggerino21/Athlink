/**
 * Whether the chat tab is on screen. Set by `useChat`, read by the notification
 * handler in App.tsx, which lives outside React.
 */
let open = false;
export const setChatOpen = (value: boolean) => { open = value; };
export const isChatOpen = () => open;
