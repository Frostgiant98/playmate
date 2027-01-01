export function tweenInScale(
  scene: Phaser.Scene,
  object: Phaser.GameObjects.GameObject & {
    setScale?: (scale: number) => unknown;
  },
  onComplete?: () => void,
): void {
  if (typeof object.setScale !== 'function') {
    onComplete?.();
    return;
  }
  object.setScale(0.55);
  scene.tweens.add({
    targets: object,
    scale: 1,
    alpha: 1,
    duration: 220,
    ease: 'Back.Out',
    onComplete,
  });
}
