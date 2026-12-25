/** Focus inside the tap itself: a second tap has no new address to go to, and iOS raises the keyboard only during a tap. */
export function focusCommentField(): void {
  const field = document.getElementById('comment-field');
  field?.focus({preventScroll: true});
  field?.scrollIntoView({block: 'center'});
}
