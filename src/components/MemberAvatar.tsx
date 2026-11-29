import React, { useState } from 'react';

interface MemberAvatarProps {
  name: string;
  avatar?: string;
  size?: 'sm' | 'md' | 'lg';
  active?: boolean;
}

const AVATAR_PALETTES = [
  'bg-emerald-700 text-white',
  'bg-teal-700 text-white',
  'bg-green-800 text-white',
  'bg-sky-700 text-white',
  'bg-amber-700 text-white',
  'bg-slate-700 text-white',
];

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function getPalette(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return AVATAR_PALETTES[Math.abs(hash) % AVATAR_PALETTES.length];
}

export const MemberAvatar: React.FC<MemberAvatarProps> = ({
  name,
  avatar,
  size = 'md',
  active = true,
}) => {
  const [imgError, setImgError] = useState(false);

  const dims =
    size === 'sm'
      ? 'h-9 w-9 text-xs'
      : size === 'lg'
      ? 'h-14 w-14 text-lg'
      : 'h-11 w-11 text-sm';

  const showImg = Boolean(avatar && avatar.trim() && !imgError);

  return (
    <div
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-bold select-none ${dims} ${
        showImg ? 'bg-slate-200 dark:bg-slate-800' : getPalette(name)
      } ${!active ? 'opacity-60 grayscale' : ''}`}
    >
      {showImg ? (
        <img
          src={avatar}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <span>{getInitials(name)}</span>
      )}
    </div>
  );
};
