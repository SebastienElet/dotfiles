return {
  {
    "mason-org/mason.nvim",
    opts = {
      registries = { "github:mason-org/mason-registry@2026-10-23-zesty-flash" },
      ensure_installed = {
        "cspell",
        "docker-compose-language-service",
        "dockerfile-language-server",
        "eslint-lsp",
        "json-lsp",
        "lua-language-server",
        "markdown-toc",
        "marksman",
        "prisma-language-server",
        "shfmt",
        "stylua",
        "tree-sitter-cli",
        "vtsls",
      },
    },
    -- LazyVim starts ensure_installed with async p:install(); headless +qa then aborts them.
    config = function(_, opts)
      require("mason").setup(opts)
      local mr = require("mason-registry")
      mr:on("package:install:success", function()
        vim.defer_fn(function()
          require("lazy.core.handler.event").trigger({
            event = "FileType",
            buf = vim.api.nvim_get_current_buf(),
          })
        end, 100)
      end)

      local function missing_tools()
        local missing = {}
        for _, tool in ipairs(opts.ensure_installed) do
          local p = mr.get_package(tool)
          if not p:is_installed() then
            missing[#missing + 1] = tool
          end
        end
        return missing
      end

      local is_headless = require("mason-core.platform").is_headless
      if is_headless then
        mr.refresh()
        local missing = missing_tools()
        if #missing > 0 then
          require("mason.api.command").MasonInstall(missing)
        end
      else
        mr.refresh(function()
          for _, tool in ipairs(missing_tools()) do
            mr.get_package(tool):install()
          end
        end)
      end
    end,
  },
}
