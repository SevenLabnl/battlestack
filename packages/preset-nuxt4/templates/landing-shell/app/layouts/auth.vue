<template>
    <div class="min-h-screen flex items-center justify-center bg-muted px-4 py-12">
        <UCard
            class="w-full max-w-5xl overflow-hidden rounded-2xl shadow-xl"
            :ui="{ body: 'p-0 sm:p-0' }"
        >
            <div class="grid grid-cols-1 md:grid-cols-2 md:min-h-140">
                <div class="hidden md:block">
                    <img
                        src="/img/auth-cover.svg"
                        alt=""
                        class="h-full w-full object-cover"
                        aria-hidden="true"
                    />
                </div>
                <div class="flex flex-col justify-center gap-8 p-6 sm:p-12">
                    <NuxtLink
                        to="/"
                        class="self-start text-xl text-highlighted"
                    >
                        <AppLogo />
                    </NuxtLink>
                    <slot />
                </div>
            </div>
        </UCard>
    </div>
</template>
